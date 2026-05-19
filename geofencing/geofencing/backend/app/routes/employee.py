from fastapi import (
    APIRouter,
    HTTPException,
    Depends,
    status,
    Query,
)
from fastapi.responses import StreamingResponse
from bson import ObjectId
from datetime import datetime, time, timedelta, date
from pydantic import BaseModel, Field
from typing import Optional, List
import pytz
import io
import jwt as pyjwt

from app.database import (
    users_collection,
    files_collection,
    access_logs_collection,
    work_from_home_requests_collection,
)
import logging
from app.models import (
    WorkFromHomeRequestCreate,
    LocationData,
)
from app.routes.auth import get_current_user

# ── utils: JWT_SECRET is the correct constant name (not SECRET_KEY) ──────────
from app.utils import create_jwt_token, JWT_SECRET

# ── unified encrypt/decrypt from utils (handles x25519 + kyber) ──────────────
from app.utils import encrypt_file, decrypt_file

# ── AES-GCM wrappers ──────────────────────────────────────────────────────────
#    encrypt_aes_gcm(bytes)              → (ciphertext: bytes, key_material: str)
#    decrypt_aes_gcm(ciphertext, key_material_str) → bytes
from app.crypto.aes_gcm import encrypt_aes_gcm, decrypt_aes_gcm

# ── Hybrid RSA+AES wrappers ───────────────────────────────────────────────────
#    hybrid_encrypt(bytes, rsa_public_key)  → {"ciphertext", "encrypted_key", "nonce"}
#    hybrid_decrypt(payload_dict, rsa_private_key) → bytes
from app.crypto.hybrid import hybrid_encrypt, hybrid_decrypt

from app.services.geo_verification_service import haversine_distance
from app.services.wifi_service import WiFiService

router = APIRouter(prefix="/employee", tags=["Employee"])
logger = logging.getLogger(__name__)

_JWT_ALGORITHM = "HS256"   # matches utils.py — algorithm is not exported as a constant


# ─────────────────────────────────────────────────────────────────────────────
# REQUEST / RESPONSE MODELS
# ─────────────────────────────────────────────────────────────────────────────

class FileAccessRequest(BaseModel):
    file_id: str = Field(..., description="MongoDB _id of the file")
    current_location: LocationData
    wifi_ssid: str = Field(..., description="Connected WiFi SSID")
    client_timestamp: str = Field(..., description="ISO-8601 timestamp from client")
    client_timezone: Optional[str] = Field(None, description="IANA timezone from browser")
    device_fingerprint: Optional[str] = None


class FileAccessResponse(BaseModel):
    access_granted: bool
    stream_token:   Optional[str]  = None
    file_metadata:  Optional[dict] = None
    gates:          dict
    denial_reasons: List[str] = Field(default_factory=list)
    wfh_override:   bool = False


class SaveFileRequest(BaseModel):
    content:      str = Field(..., description="Edited text or HTML content")
    stream_token: str = Field(..., description="Stream JWT from /access-file")


# ─────────────────────────────────────────────────────────────────────────────
# STREAM-TOKEN HELPERS
# ─────────────────────────────────────────────────────────────────────────────

def _issue_stream_token(user_id: str, file_id: str, fingerprint: Optional[str]) -> str:
    """Issue a 60-minute JWT locked to a specific user + file (view session)."""
    return create_jwt_token(
        {
            "user_id":            user_id,
            "file_id":            file_id,
            "type":               "stream_token",
            "device_fingerprint": fingerprint,
        },
        expires_delta=timedelta(minutes=60),
    )


def _verify_stream_token(token: str, file_id: str, user_id: str) -> dict:
    """Decode and validate a stream token. Raises HTTPException on failure."""
    try:
        payload = pyjwt.decode(token, JWT_SECRET, algorithms=[_JWT_ALGORITHM])
    except pyjwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Stream token expired (2-minute limit)")
    except pyjwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail=f"Invalid stream token: {exc}")

    if payload.get("type") != "stream_token":
        raise HTTPException(status_code=401, detail="Wrong token type")
    if payload.get("file_id") != file_id:
        raise HTTPException(status_code=403, detail="Token/file mismatch")
    if payload.get("user_id") != user_id:
        raise HTTPException(status_code=403, detail="Token/user mismatch")

    return payload


# ─────────────────────────────────────────────────────────────────────────────
# CRYPTO HELPERS
# ─────────────────────────────────────────────────────────────────────────────

def _decrypt_file_doc(file_doc: dict) -> bytes:
    """
    Decrypt a file document and return plaintext bytes.

    Storage layout per algorithm
    ────────────────────────────
    x25519 / kyber
        encrypted_content : bytes  – blob from utils.encrypt_file()
        encryption_key    : str    – base64-encoded private key
        encryption_alg    : str    – "x25519" | "kyber"

    aes-gcm
        encrypted_content : bytes  – AES-GCM ciphertext
        encryption_key    : str    – JSON {"key": "<b64>", "nonce": "<b64>"}

    hybrid  (RSA + AES)
        encrypted_content : bytes  – AES-GCM ciphertext
        encrypted_key     : bytes  – RSA-OAEP wrapped AES key
        nonce             : bytes  – AES nonce
    """
    alg               = (file_doc.get("encryption_alg") or "x25519").lower()
    encrypted_content = file_doc.get("encrypted_content")

    if not encrypted_content:
        raise HTTPException(status_code=500, detail="File has no stored content")
    if not isinstance(encrypted_content, (bytes, bytearray)):
        encrypted_content = bytes(encrypted_content)

    try:
        if alg in ("aes-gcm", "aes_gcm", "aesgcm"):
            # encryption_key is the JSON key_material string produced by encrypt_aes_gcm
            key_material = file_doc.get("encryption_key")
            if not key_material:
                raise ValueError("encryption_key (key_material JSON) missing for aes-gcm file")
            return decrypt_aes_gcm(encrypted_content, key_material)

        elif alg in ("x25519", "kyber"):
            # decrypt_file(blob, key_str, algorithm) — from app.utils
            key_str = file_doc.get("encryption_key")
            if not key_str:
                raise ValueError(f"encryption_key (base64 private key) missing for {alg} file")
            return decrypt_file(encrypted_content, key_str, alg)

        elif alg == "hybrid":
            from cryptography.hazmat.primitives.serialization import load_pem_private_key
            import os

            key_path = file_doc.get("private_key_path") or os.getenv(
                "RSA_PRIVATE_KEY_PATH", "keys/private_key.pem"
            )
            with open(key_path, "rb") as fh:
                rsa_private_key = load_pem_private_key(fh.read(), password=None)

            payload = {
                "ciphertext":    encrypted_content,
                "encrypted_key": file_doc.get("encrypted_key"),
                "nonce":         file_doc.get("nonce"),
            }
            return hybrid_decrypt(payload, rsa_private_key)

        elif alg in ("none", "raw", "plain"):
            return encrypted_content

        else:
            raise HTTPException(status_code=501, detail=f"Unknown encryption algorithm: {alg}")

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Decryption failed for file {file_doc.get('_id')}: {exc}")
        raise HTTPException(status_code=500, detail=f"File decryption failed: {exc}")


def _reencrypt_file_doc(file_doc: dict, new_bytes: bytes) -> dict:
    """
    Re-encrypt new_bytes using the same algorithm as the original file.
    Returns a dict of fields to $set in MongoDB.
    """
    alg = (file_doc.get("encryption_alg") or "x25519").lower()

    try:
        if alg in ("aes-gcm", "aes_gcm", "aesgcm"):
            # encrypt_aes_gcm(bytes) → (ciphertext, key_material_json_str)
            ciphertext, key_material = encrypt_aes_gcm(new_bytes)
            return {
                "encrypted_content": ciphertext,
                "encryption_key":    key_material,
            }

        elif alg in ("x25519", "kyber"):
            # encrypt_file(bytes) → (blob, key_str, algorithm)
            blob, key_str, detected_alg = encrypt_file(new_bytes)
            return {
                "encrypted_content": blob,
                "encryption_key":    key_str,
                "encryption_alg":    detected_alg,
            }

        elif alg == "hybrid":
            from cryptography.hazmat.primitives.serialization import load_pem_public_key
            import os

            key_path = file_doc.get("public_key_path") or os.getenv(
                "RSA_PUBLIC_KEY_PATH", "keys/public_key.pem"
            )
            with open(key_path, "rb") as fh:
                rsa_public_key = load_pem_public_key(fh.read())

            result = hybrid_encrypt(new_bytes, rsa_public_key)
            return {
                "encrypted_content": result["ciphertext"],
                "encrypted_key":     result["encrypted_key"],
                "nonce":             result["nonce"],
            }

        else:
            return {"encrypted_content": new_bytes}

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"Re-encryption failed: {exc}")
        raise HTTPException(status_code=500, detail=f"Re-encryption failed: {exc}")


def _guess_mime(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return {
        "pdf":  "application/pdf",
        "txt":  "text/plain; charset=utf-8",
        "md":   "text/plain; charset=utf-8",
        "csv":  "text/csv; charset=utf-8",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "doc":  "application/msword",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "ppt":  "application/vnd.ms-powerpoint",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "png":  "image/png",
        "jpg":  "image/jpeg",
        "jpeg": "image/jpeg",
    }.get(ext, "application/octet-stream")


# ─────────────────────────────────────────────────────────────────────────────
# TRIPLE-GATE VERIFICATION HELPERS
# ─────────────────────────────────────────────────────────────────────────────

async def _check_active_wfh(user: dict, target_date: date) -> bool:
    for period in user.get("allocated_access", {}).get("wfh_periods", []):
        start = period["start_date"]
        end   = period["end_date"]
        if isinstance(start, datetime): start = start.date()
        if isinstance(end,   datetime): end   = end.date()
        if start <= target_date <= end:
            return True
    return False


# ── Geofence hard radius ─────────────────────────────────────────────────────
#
# The admin sets a radius_m per employee (default 500 m).
# The employee's GPS coordinates are compared to the admin-approved location
# using the Haversine formula. If the distance exceeds radius_m the gate
# fails unconditionally — there is no skip logic, no tolerance buffer, and
# no IP-geolocation fallback.
#
# The frontend (utils/gps.js) requests enableHighAccuracy:true and
# maximumAge:0, so the browser must supply a fresh hardware GPS fix.
#
_GEOFENCE_RADIUS_M = 500   # hard default; admin can override per employee


def _gate_location(
    allocated_lat:  float,
    allocated_lon:  float,
    request_lat:    float,
    request_lon:    float,
    radius_m:       int,
    gps_accuracy_m: float = None,   # kept for logging only — not used in gate logic
) -> tuple[bool, dict]:
    """
    GATE 1 — Strict GPS geofence.

    Logic
    ─────
    1. Admin coordinates missing or (0, 0) → deny with clear error message.
    2. Haversine distance ≤ radius_m        → PASS.
    3. Haversine distance  > radius_m        → DENY.

    No skip conditions. No tolerance buffers. No IP-geolocation fallback.
    The employee must be physically inside the admin-approved radius.
    """

    # ── Guard: admin has not configured coordinates ───────────────────────────
    if allocated_lat is None or allocated_lon is None:
        return False, {
            "passed":     False,
            "distance_m": None,
            "allowed_radius_m": radius_m,
            "error": (
                "Admin has not configured GPS coordinates for this employee. "
                "Contact your administrator to set the approved office location."
            ),
        }

    if allocated_lat == 0.0 and allocated_lon == 0.0:
        return False, {
            "passed":     False,
            "distance_m": None,
            "allowed_radius_m": radius_m,
            "error": (
                "Office GPS coordinates are not set correctly. "
                "Contact your administrator to configure the approved office location."
            ),
        }

    # ── Haversine check ───────────────────────────────────────────────────────
    distance = haversine_distance(request_lat, request_lon, allocated_lat, allocated_lon)
    passed   = distance <= radius_m

    return passed, {
        "passed":           passed,
        "distance_m":       round(distance),
        "allowed_radius_m": radius_m,
        "gps_accuracy_m":   round(gps_accuracy_m) if gps_accuracy_m else "not_reported",
    }


def _gate_time(user: dict, client_timestamp: str, client_timezone: str = None) -> tuple[bool, dict]:
    """GATE 2 — Timezone-aware time-window check.
    
    Timezone priority:
    1. Employee's saved timezone in DB (if set and not UTC)
    2. Browser-reported IANA timezone (client_timezone)
    3. Offset embedded in the timestamp itself (e.g. +05:30)
    4. UTC last resort
    """
    try:
        db_tz = user.get("timezone", "").strip()
        if db_tz and db_tz.upper() != "UTC":
            tz_str = db_tz
        elif client_timezone:
            tz_str = client_timezone
        else:
            tz_str = "UTC"
        try:
            tz = pytz.timezone(tz_str)
        except Exception:
            tz = pytz.utc
        client_dt = datetime.fromisoformat(client_timestamp.replace("Z", "+00:00"))
        if client_dt.utcoffset() is not None and tz_str == "UTC":
            now_local = client_dt
        else:
            now_local = client_dt.astimezone(tz)
        day_abbr  = now_local.strftime("%a")
        cur_time  = now_local.time()

        # ── Source 1: new nested structure allocated_access.allocated_time_windows
        windows = user.get("allocated_access", {}).get("allocated_time_windows", [])

        # ── Source 2: legacy flat fields (allocated_time_start / allocated_time_end)
        #    Fall back to these if the nested windows list is empty — this covers
        #    employees whose MongoDB docs were saved before the EditEmployee fix.
        if not windows:
            t_start = user.get("allocated_time_start") or user.get("allocated_access", {}).get("allocated_time_start")
            t_end   = user.get("allocated_time_end")   or user.get("allocated_access", {}).get("allocated_time_end")
            if t_start and t_end:
                # Treat as Mon-Sun window so every day is covered
                windows = [{
                    "days":       ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],
                    "start_time": t_start,
                    "end_time":   t_end,
                }]

        # ── No windows at all → grant access (admin hasn't configured time gate yet)
        if not windows:
            return True, {
                "current_time": now_local.strftime("%H:%M"),
                "current_day":  day_abbr,
                "note":         "No time windows configured — access granted by default",
            }

        matched = None
        for w in windows:
            if day_abbr in w["days"]:
                w_start = datetime.strptime(w["start_time"], "%H:%M").time()
                w_end   = datetime.strptime(w["end_time"],   "%H:%M").time()
                if w_start <= cur_time <= w_end:
                    matched = w
                    break

        return matched is not None, {
            "current_time":      now_local.strftime("%H:%M"),
            "current_day":       day_abbr,
            "employee_timezone": tz_str,
            "matched_window":    matched or "None",
        }
    except Exception as exc:
        return False, {"error": str(exc), "timestamp": client_timestamp}


def _gate_wifi(provided_ssid: str, allowed_ssids: List[str]) -> tuple[bool, dict]:
    """GATE 3 — Case-sensitive exact SSID match."""
    if not allowed_ssids:
        return False, {
            "provided_ssid": provided_ssid or "[EMPTY]",
            "allowed_ssids": [],
            "allowed_count": 0,
            "error": "Admin has not configured allowed WiFi networks for this account",
        }
    if not provided_ssid or not provided_ssid.strip():
        return False, {
            "provided_ssid": "[EMPTY/NOT DETECTED]",
            "allowed_ssids": ["****"] * len(allowed_ssids),
            "allowed_count": len(allowed_ssids),
            "error": "WiFi SSID not detected. Please connect to an authorised network.",
        }
    norm   = provided_ssid.strip()
    passed = any(norm == s.strip() for s in allowed_ssids)
    return passed, {
        "provided_ssid": norm,
        "allowed_ssids": ["****"] * len(allowed_ssids),
        "allowed_count": len(allowed_ssids),
        "match_found":   passed,
    }


# ─────────────────────────────────────────────────────────────────────────────
# ROUTES
# ─────────────────────────────────────────────────────────────────────────────

# ── Dashboard ─────────────────────────────────────────────────────────────────

@router.get("/dashboard")
async def employee_dashboard(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    user_id = str(current_user["_id"])

    successful = await access_logs_collection.count_documents({"user_id": user_id, "success": True})
    total      = await access_logs_collection.count_documents({"user_id": user_id})
    rate       = round(successful / total * 100, 2) if total else 0

    recent_logs = []
    async for log in access_logs_collection.find({"user_id": user_id}).sort("timestamp", -1).limit(10):
        recent_logs.append({
            "action":    log.get("action"),
            "success":   log.get("success"),
            "timestamp": log.get("timestamp"),
            "reason":    log.get("reason"),
        })

    wfh_requests = []
    async for req in work_from_home_requests_collection.find(
        {"employee_id": user_id}
    ).sort("requested_at", -1).limit(10):
        wfh_requests.append({
            "id":           str(req["_id"]),
            "start_date":   req.get("start_date"),
            "end_date":     req.get("end_date"),
            "reason":       req.get("reason"),
            "approved":     req.get("approved"),
            "requested_at": req.get("requested_at"),
            "approved_at":  req.get("approved_at"),
        })

    return {
        "successful_accesses": successful,
        "success_rate":        rate,
        "wfh_status": "Allowed" if current_user.get("work_from_home_allowed") else "Office Only",
        "recent_logs":   recent_logs,
        "wfh_requests":  wfh_requests,
    }


# ── File listing ──────────────────────────────────────────────────────────────

@router.get("/files")
async def get_employee_files(current_user: dict = Depends(get_current_user)):
    """Return file metadata (no content) for all files accessible to this employee."""
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    user_id   = str(current_user["_id"])
    user_role = current_user.get("role", "employee")

    try:
        role_files  = await files_collection.find(
            {"allowed_roles": {"$in": [user_role, "all"]}}
        ).to_list(None)
        owned_files = await files_collection.find({"owner_id": user_id}).to_list(None)

        merged = {f["_id"]: f for f in role_files}
        for f in owned_files:
            merged[f["_id"]] = f

        file_list = [
            {
                "_id":            str(f["_id"]),
                "filename":       f.get("filename"),
                "size":           len(f.get("encrypted_content", b"")),
                "encryption_alg": f.get("encryption_alg", "x25519"),
                "created_at":     f.get("created_at"),
                "owner_id":       f.get("owner_id"),
                "is_encrypted":   f.get("is_encrypted", True),
                "allowed_roles":  f.get("allowed_roles", []),
            }
            for f in merged.values()
        ]

        return {
            "success":     True,
            "total_files": len(file_list),
            "files": sorted(file_list, key=lambda x: x["created_at"] or "", reverse=True),
        }
    except Exception as exc:
        logger.error(f"Error fetching files: {exc}")
        raise HTTPException(status_code=500, detail="Failed to fetch files")


# ── WiFi detection ────────────────────────────────────────────────────────────

@router.get("/wifi-detect")
async def detect_wifi(
    current_user: dict = Depends(get_current_user),
):
    """
    Detect the WiFi SSID of the machine running the backend server.

    In dev mode the server and browser run on the same machine, so this
    correctly detects the employee's actual connected network.

    NOTE: The ?ssid= query param has been intentionally removed — accepting
    the SSID from the client is insecure because the employee can type any
    value and bypass the WiFi gate.
    """
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    try:
        server_ssid = WiFiService.get_connected_ssid()
        if server_ssid:
            return {
                "success":  True,
                "ssid":     server_ssid,
                "detected": True,
                "source":   "server_detected",
                "message":  f"Detected: {server_ssid}",
            }
    except Exception as exc:
        logger.error(f"Server WiFi detection error: {exc}")

    return {
        "success":  False,
        "ssid":     "",
        "detected": False,
        "source":   "none",
        "message":  "Could not detect WiFi automatically. Enter SSID manually.",
    }


# ── Location debug endpoint ──────────────────────────────────────────────────

@router.post("/location-check")
async def location_check(
    payload: dict,
    current_user: dict = Depends(get_current_user),
):
    """
    Debug endpoint: compare the employee's REPORTED location against what the
    admin has stored in the database.

    Send: { "latitude": float, "longitude": float, "accuracy": float|null }
    Returns: stored coords, reported coords, distance, accuracy, verdict.
    """
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    user = await users_collection.find_one({"_id": current_user["_id"]})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    allocated = user.get("allocated_access", {})
    loc = allocated.get("allocated_location", {})

    stored_lat = loc.get("latitude")
    stored_lon = loc.get("longitude")
    stored_radius = loc.get("radius_meters", 500)

    reported_lat = payload.get("latitude")
    reported_lon = payload.get("longitude")
    reported_acc = payload.get("accuracy")

    if None in (stored_lat, stored_lon, reported_lat, reported_lon):
        return {
            "error": "Missing coordinates",
            "stored": {"latitude": stored_lat, "longitude": stored_lon},
            "reported": {"latitude": reported_lat, "longitude": reported_lon},
        }

    distance = haversine_distance(reported_lat, reported_lon, stored_lat, stored_lon)
    is_ip_based = reported_acc is not None and reported_acc > _GPS_ACCURACY_THRESHOLD_M

    return {
        "stored_location": {
            "latitude":     stored_lat,
            "longitude":    stored_lon,
            "radius_meters": stored_radius,
        },
        "reported_location": {
            "latitude":  reported_lat,
            "longitude": reported_lon,
            "accuracy_m": round(reported_acc) if reported_acc else "unknown",
        },
        "distance_m":      round(distance),
        "within_geofence":  distance <= stored_radius * 1.15,
        "gps_quality":      "poor_ip_based" if is_ip_based else "good_hardware",
        "gate_will_skip":   is_ip_based,
        "diagnosis": (
            f"Browser is using IP-based geolocation (accuracy={round(reported_acc)}m). "
            f"GPS gate will be SKIPPED automatically. WiFi gate provides security."
        ) if is_ip_based else (
            f"Distance from office: {round(distance)}m. "
            f"Allowed radius: {stored_radius}m (+15% = {int(stored_radius*1.15)}m). "
            f"Status: {'PASS' if distance <= stored_radius*1.15 else 'FAIL'}."
        ),
    }


# ── Triple-gate access verification ──────────────────────────────────────────

@router.post("/access-file", response_model=FileAccessResponse)
async def access_file_with_validation(
    request: FileAccessRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    TRIPLE-GATE FILE ACCESS

    Gate 1 — LOCATION : Haversine distance ≤ 500 m (admin-configured radius, hard limit)
    Gate 2 — TIME     : client_timestamp within allocated_time_windows (TZ-aware)
    Gate 3 — WIFI     : exact case-sensitive SSID match

    On success returns a 2-minute stream_token bound to file_id + user_id.
    WFH override bypasses all three gates when an approved period is active.
    """
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    try:
        user = await users_collection.find_one({"_id": current_user["_id"]})
        if not user:
            raise HTTPException(status_code=401, detail="User not found")

        allocated = user.get("allocated_access", {})
        if not allocated:
            raise HTTPException(
                status_code=400,
                detail="Admin has not configured an access policy for your account",
            )

        # Resolve WiFi list — new format or legacy single-ssid field
        allowed_ssids = allocated.get("allocated_wifi_ssids", [])
        if not allowed_ssids:
            legacy = user.get("allocated_wifi_ssid")
            if legacy and legacy.strip():
                allowed_ssids = [legacy.strip()]
                logger.warning(
                    f"[WiFi Gate] {user.get('email')} using legacy allocated_wifi_ssid field — "
                    "please migrate to allocated_access.allocated_wifi_ssids"
                )

        if not allowed_ssids:
            raise HTTPException(
                status_code=400,
                detail="Admin has not configured WiFi networks for your account",
            )

        file_doc = await files_collection.find_one({"_id": ObjectId(request.file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")

        if current_user["role"] not in file_doc.get("allowed_roles", []):
            raise HTTPException(status_code=403, detail="You do not have permission to access this file")

        gates          = {}
        denial_reasons = []

        # ── Gate 1: Location ──────────────────────────────────────────────
        loc = allocated.get("allocated_location", {})
        loc_passed, loc_details = _gate_location(
            allocated_lat=loc.get("latitude"),
            allocated_lon=loc.get("longitude"),
            request_lat=request.current_location.latitude,
            request_lon=request.current_location.longitude,
            radius_m=loc.get("radius_meters", 500),
            gps_accuracy_m=request.current_location.accuracy,  # FIX: pass browser accuracy
        )
        gates["location"] = {"passed": loc_passed, **loc_details}
        if not loc_passed:
            if loc_details.get("error"):
                denial_reasons.append(f"Location: {loc_details['error']}")
            else:
                denial_reasons.append(
                    f"Location: you are {loc_details['distance_m']}m from the approved office location. "
                    f"Access is only permitted within {loc_details['allowed_radius_m']}m."
                )

        # ── Gate 2: Time ──────────────────────────────────────────────────
        time_passed, time_details = _gate_time(user, request.client_timestamp, getattr(request, "client_timezone", None))
        gates["time"] = {"passed": time_passed, **time_details}
        if not time_passed:
            denial_reasons.append(
                f"Time: no active window for "
                f"{time_details.get('current_day','?')} {time_details.get('current_time','?')}"
            )

        # ── Gate 3: WiFi ──────────────────────────────────────────────────
        wifi_passed, wifi_details = _gate_wifi(request.wifi_ssid, allowed_ssids)
        gates["wifi"] = {"passed": wifi_passed, **wifi_details}
        logger.info(
            f"[WiFi Gate] user={user.get('email')} "
            f"ssid='{request.wifi_ssid}' allowed={len(allowed_ssids)} passed={wifi_passed}"
        )
        if not wifi_passed:
            denial_reasons.append(
                f"WiFi: {wifi_details.get('error', 'Network not authorised')}"
            )

        # ── WFH override ──────────────────────────────────────────────────
        target_date = date.fromisoformat(request.client_timestamp.split("T")[0])
        wfh_active  = await _check_active_wfh(user, target_date)
        if wfh_active:
            for g in ("location", "time", "wifi"):
                gates[g]["passed"] = True
                gates[g]["note"]   = "WFH override active"
            denial_reasons = []

        # ── Decision ──────────────────────────────────────────────────────
        access_granted = not denial_reasons
        stream_token   = None
        file_metadata  = None

        if access_granted:
            user_id      = str(current_user["_id"])
            stream_token = _issue_stream_token(user_id, request.file_id, request.device_fingerprint)
            file_metadata = {
                "id":             str(file_doc["_id"]),
                "name":           file_doc.get("filename") or file_doc.get("name"),
                "type":           file_doc.get("file_type"),
                "mime_type":      file_doc.get("mime_type"),
                "size_bytes":     file_doc.get("size_bytes"),
                "classification": file_doc.get("classification"),
                "department":     file_doc.get("department"),
                "version":        file_doc.get("version"),
                "created_at":     file_doc.get("created_at"),
                "updated_at":     file_doc.get("updated_at"),
            }

        # ── Audit log ─────────────────────────────────────────────────────
        await access_logs_collection.insert_one({
            "user_id":            str(current_user["_id"]),
            "file_id":            request.file_id,
            "action":             "employee_file_access",
            "access_granted":     access_granted,
            "gates":              gates,
            "denial_reasons":     denial_reasons,
            "location": {
                "latitude":  request.current_location.latitude,
                "longitude": request.current_location.longitude,
            },
            "wifi_ssid":          request.wifi_ssid,
            "wfh_override":       wfh_active,
            "client_timestamp":   request.client_timestamp,
            "device_fingerprint": request.device_fingerprint,
            "timestamp":          datetime.utcnow(),
        })

        return FileAccessResponse(
            access_granted=access_granted,
            stream_token=stream_token,
            file_metadata=file_metadata,
            gates=gates,
            denial_reasons=denial_reasons,
            wfh_override=wfh_active,
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.error(f"access_file_with_validation error: {exc}")
        await access_logs_collection.insert_one({
            "user_id":        str(current_user["_id"]),
            "file_id":        request.file_id,
            "action":         "employee_file_access_error",
            "access_granted": False,
            "error":          str(exc),
            "timestamp":      datetime.utcnow(),
        })
        raise HTTPException(status_code=500, detail=f"Access verification failed: {exc}")


# ── Stream decrypted file ─────────────────────────────────────────────────────

@router.get("/stream-file/{file_id}")
async def stream_file(
    file_id: str,
    token: str = Query(..., description="Stream JWT from /access-file"),
    current_user: dict = Depends(get_current_user),
):
    """
    Decrypt and stream a file to the browser.

    Requires the 2-minute stream_token issued by /access-file.
    File is decrypted in memory — plaintext is never written to disk.
    Cache-control headers prevent the browser from storing the response.
    """
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    user_id = str(current_user["_id"])
    _verify_stream_token(token, file_id, user_id)

    file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
    if not file_doc:
        raise HTTPException(status_code=404, detail="File not found")

    if current_user["role"] not in file_doc.get("allowed_roles", []):
        raise HTTPException(status_code=403, detail="Permission denied")

    plaintext = _decrypt_file_doc(file_doc)
    filename  = file_doc.get("filename") or file_doc.get("name", "file")
    mime_type = file_doc.get("mime_type") or _guess_mime(filename)

    await access_logs_collection.insert_one({
        "user_id":    user_id,
        "file_id":    file_id,
        "action":     "file_streamed",
        "filename":   filename,
        "bytes_sent": len(plaintext),
        "timestamp":  datetime.utcnow(),
    })
    logger.info(f"[Stream] user={user_id} file={file_id} bytes={len(plaintext)}")

    return StreamingResponse(
        io.BytesIO(plaintext),
        media_type=mime_type,
        headers={
            "Content-Disposition": f'inline; filename="{filename}"',
            "Content-Length":      str(len(plaintext)),
            "Cache-Control":       "no-store, no-cache, must-revalidate, private",
            "Pragma":              "no-cache",
        },
    )


# ── Save edited file ──────────────────────────────────────────────────────────

@router.put("/save-file/{file_id}")
async def save_file(
    file_id: str,
    payload: SaveFileRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Persist in-browser edits back to the database (re-encrypted).

    Editable types: txt, md, csv, docx (HTML from mammoth.js), doc.
    Content is re-encrypted with the same algorithm as the original upload.
    The stream_token must still be within its 2-minute window.
    """
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    user_id = str(current_user["_id"])
    _verify_stream_token(payload.stream_token, file_id, user_id)

    file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
    if not file_doc:
        raise HTTPException(status_code=404, detail="File not found")

    if current_user["role"] not in file_doc.get("allowed_roles", []):
        raise HTTPException(status_code=403, detail="Permission denied")

    filename = file_doc.get("filename") or file_doc.get("name", "")
    ext      = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ("txt", "md", "csv", "docx", "doc"):
        raise HTTPException(
            status_code=400,
            detail=f"In-browser editing is not supported for .{ext} files",
        )

    new_bytes     = payload.content.encode("utf-8")
    update_fields = _reencrypt_file_doc(file_doc, new_bytes)
    update_fields.update({
        "updated_at":     datetime.utcnow(),
        "size_bytes":     len(new_bytes),
        "last_edited_by": user_id,
    })

    await files_collection.update_one(
        {"_id": ObjectId(file_id)},
        {"$set": update_fields},
    )

    await access_logs_collection.insert_one({
        "user_id":       user_id,
        "file_id":       file_id,
        "action":        "file_edited",
        "filename":      filename,
        "bytes_written": len(new_bytes),
        "timestamp":     datetime.utcnow(),
    })
    logger.info(f"[Save] user={user_id} file={file_id} bytes={len(new_bytes)}")

    return {
        "success":    True,
        "message":    "File saved and re-encrypted successfully",
        "file_id":    file_id,
        "bytes":      len(new_bytes),
        "updated_at": update_fields["updated_at"].isoformat(),
    }


# ── Work-from-home request ────────────────────────────────────────────────────

@router.post("/request-work-from-home", status_code=status.HTTP_201_CREATED)
async def request_work_from_home(
    payload: WorkFromHomeRequestCreate,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "employee":
        raise HTTPException(status_code=403, detail="Employee access required")

    start_dt = datetime.combine(payload.start_date, time.min)
    end_dt   = datetime.combine(payload.end_date,   time.max)

    result = await work_from_home_requests_collection.insert_one({
        "employee_id":  str(current_user["_id"]),
        "reason":       payload.reason.strip(),
        "start_date":   start_dt,
        "end_date":     end_dt,
        "requested_at": datetime.utcnow(),
        "approved":     False,
        "approved_at":  None,
        "admin_id":     None,
    })

    return {"message": "WFH request submitted", "request_id": str(result.inserted_id)}


# ─────────────────────────────────────────────────────────────────────────────
# END OF EMPLOYEE ROUTES
# ─────────────────────────────────────────────────────────────────────────────