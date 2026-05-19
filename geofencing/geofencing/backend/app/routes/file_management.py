"""
File Management Routes — Browser-Based File Viewer + Triple-Gate Access Control

Endpoints:
- POST   /api/files/upload              Upload & encrypt file
- GET    /api/files/list                List files visible to user's role
- GET    /api/files/{id}/metadata       File info (no content)
- POST   /api/access/verify             **NEW: 3-gate access verification (location, time, wifi)**
- POST   /api/files/{id}/request-access Triggers geo + role check, returns temp token
- GET    /api/files/{id}/stream         Stream decrypted content (2-min token only)
- PUT    /api/files/{id}/save           Save edits (creates new version)
- GET    /api/files/{id}/versions       Version history
- DELETE /api/files/{id}                Soft-delete (admin only)
"""

from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, Query
from fastapi.responses import StreamingResponse
from bson import ObjectId
from datetime import datetime, timedelta, time, date
from pydantic import BaseModel, Field
from typing import Optional, List
import os
import io
import hashlib
import pytz

from app.database import (
    files_collection,
    users_collection,
    access_logs_collection,
    work_from_home_requests_collection,
)
from app.models import (
    LocationData, 
    AccessVerifyRequest, 
    AccessVerifyResponse,
    TimeWindow,
    AllocatedAccess,
)
from app.routes.auth import get_current_user
from app.services.geo_verification_service import haversine_distance, calculate_geofence_radius
from app.utils import create_jwt_token, verify_jwt_token
from app.crypto.aes_gcm import encrypt_aes_gcm, decrypt_aes_gcm

router = APIRouter(prefix="/api/files", tags=["File Management"])


# ══════════════════════════════════════════════════════════════════════════════
# REQUEST/RESPONSE MODELS
# ══════════════════════════════════════════════════════════════════════════════

class FileAccessRequest(BaseModel):
    current_location: LocationData
    device_fingerprint: Optional[str] = None


class FileMetadataResponse(BaseModel):
    id: str
    name: str
    file_type: str
    mime_type: str
    size_bytes: int
    classification: str
    owner_id: str
    department: Optional[str] = None
    allowed_roles: List[str]
    geofence: dict
    version: int
    created_at: datetime
    updated_at: datetime


class FileAccessTokenResponse(BaseModel):
    stream_token: str
    expires_in: int  # seconds
    file_metadata: FileMetadataResponse


class VersionHistoryItem(BaseModel):
    version: int
    saved_at: datetime
    saved_by: str
    size_bytes: int


# ══════════════════════════════════════════════════════════════════════════════
# HELPER FUNCTIONS
# ══════════════════════════════════════════════════════════════════════════════

async def log_access(
    user_id: str,
    file_id: str,
    action: str,
    success: bool,
    reason: Optional[str] = None,
    location: Optional[dict] = None,
):
    """Log all file access attempts to access_logs collection."""
    await access_logs_collection.insert_one({
        "user_id": str(user_id),
        "file_id": file_id,
        "action": action,
        "success": success,
        "reason": reason,
        "location": location,
        "timestamp": datetime.utcnow(),
    })


async def check_wfh_approval(user_id: str, target_date) -> bool:
    """Check if user has WFH approval for the given date."""
    approval = await work_from_home_requests_collection.find_one({
        "employee_id": str(user_id),
        "approved": True,
        "start_date": {"$lte": target_date},
        "end_date": {"$gte": target_date},
    })
    return approval is not None


async def check_working_hours(user: dict) -> bool:
    """Check if current time is within user's allocated working hours."""
    if not user.get("allocated_time_start") or not user.get("allocated_time_end"):
        return True  # No time restrictions
    
    try:
        current_time = datetime.utcnow().time()
        start = datetime.strptime(user["allocated_time_start"], "%H:%M").time()
        end = datetime.strptime(user["allocated_time_end"], "%H:%M").time()
        return start <= current_time <= end
    except Exception:
        return True  # On error, allow access


# ══════════════════════════════════════════════════════════════════════════════
# HELPER FUNCTIONS — TRIPLE-GATE VERIFICATION
# ══════════════════════════════════════════════════════════════════════════════

async def check_active_wfh(user: dict, target_date: date) -> bool:
    """Check if user has active WFH approval for the given date."""
    wfh_periods = user.get("allocated_access", {}).get("wfh_periods", [])
    for period in wfh_periods:
        if period["start_date"] <= target_date <= period["end_date"]:
            return True
    return False


def verify_gate_location(
    user_lat: float,
    user_lon: float,
    request_lat: float,
    request_lon: float,
    allowed_radius_m: int
) -> tuple[bool, dict]:
    """
    GATE 1: Verify GPS location within geofence.

    Returns: (passed: bool, details: dict)
    - Hard boundary: employee must be within allowed_radius_m of the admin-approved location.
    - No tolerance buffer is applied.
    """
    distance = haversine_distance(request_lat, request_lon, user_lat, user_lon)
    passed = distance <= allowed_radius_m

    return passed, {
        "distance_m": round(distance),
        "allowed_radius_m": allowed_radius_m,
    }


def verify_gate_time(
    user: dict,
    client_timestamp: str,
    client_timezone: str = None,
) -> tuple[bool, dict]:
    """
    GATE 2: Verify time is within allocated_time_windows (timezone-aware).

    Priority for timezone resolution:
    1. Employee's saved timezone in DB  (e.g. "Asia/Kolkata")
    2. Browser-detected timezone sent by client  (e.g. "Asia/Kolkata")
    3. Offset embedded in client_timestamp  (e.g. "+05:30")
    4. UTC as last-resort fallback

    This means even if the admin never set the employee's timezone, the
    browser's reported timezone is used — fixing the common case where
    IST employees are checked against UTC time windows.
    """
    try:
        # ── Timezone resolution ───────────────────────────────────────────
        db_tz = user.get("timezone", "").strip()

        if db_tz and db_tz.upper() != "UTC":
            # Admin explicitly set a timezone — use it
            employee_tz_str = db_tz
        elif client_timezone:
            # Browser sent its IANA timezone — use as fallback
            employee_tz_str = client_timezone
        else:
            # Last resort: UTC (will be overridden by offset in timestamp below)
            employee_tz_str = "UTC"

        try:
            employee_tz = pytz.timezone(employee_tz_str)
        except Exception:
            employee_tz = pytz.utc

        # Parse client timestamp — if it carries an offset (e.g. +05:30)
        # fromisoformat will honour it automatically.
        client_dt = datetime.fromisoformat(client_timestamp.replace('Z', '+00:00'))

        # If the timestamp already has an offset, astimezone just converts.
        # If employee_tz is UTC and the timestamp has an offset we want to
        # respect the offset — only override timezone when it adds value.
        if client_dt.utcoffset() is not None and employee_tz_str == "UTC":
            # Timestamp carries its own offset: use it directly
            now_local = client_dt
        else:
            now_local = client_dt.astimezone(employee_tz)
        
        current_day = now_local.strftime("%a")  # "Mon", "Tue", etc.
        current_time = now_local.time()
        
        # Check against time windows
        windows = user.get("allocated_access", {}).get("allocated_time_windows", [])
        matched_window = None
        
        for window in windows:
            if current_day in window["days"]:
                w_start = datetime.strptime(window["start_time"], "%H:%M").time()
                w_end = datetime.strptime(window["end_time"], "%H:%M").time()
                
                if w_start <= current_time <= w_end:
                    matched_window = window
                    break
        
        passed = matched_window is not None
        
        return passed, {
            "current_time": now_local.strftime("%H:%M"),
            "current_day": current_day,
            "employee_timezone": employee_tz_str,
            "matched_window": matched_window or "None",
        }
    except Exception as e:
        return False, {"error": str(e), "timestamp": client_timestamp}


def verify_gate_wifi(
    provided_ssid: str,
    allowed_ssids: List[str]
) -> tuple[bool, dict]:
    """
    GATE 3: Verify WiFi SSID is in allowed list.
    
    Returns: (passed: bool, details: dict)
    - Case-sensitive SSID matching
    - Allows fallback values for native app integration
    """
    passed = provided_ssid in allowed_ssids
    
    # Don't expose actual SSIDs to client for security
    hidden_allowed = ["****" for _ in allowed_ssids]
    
    return passed, {
        "provided_ssid": provided_ssid,
        "allowed_ssids": hidden_allowed,
        "allowed_count": len(allowed_ssids),
    }


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: POST /api/access/verify — TRIPLE-GATE ACCESS CONTROL
# ══════════════════════════════════════════════════════════════════════════════

@router.post("/access/verify", response_model=AccessVerifyResponse)
async def verify_access(
    request: AccessVerifyRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    TRIPLE-GATE FILE ACCESS VERIFICATION
    
    All 3 gates must pass simultaneously. Failing ANY gate blocks access.
    
    Gates:
    1. LOCATION — GPS Haversine distance within geofence (hard 500 m limit, no tolerance)
    2. TIME — Current time within allocated_time_windows (timezone-aware)
    3. WIFI — Device connected to allowed WiFi SSID
    
    Returns:
    - access_granted: true only if ALL 3 gates pass
    - stream_token: 2-min JWT for file streaming (if granted)
    - gates: Per-gate results with detailed info
    - denial_reasons: List of which gates failed and why
    - wfh_override: If true, WFH approval bypassed all 3 gates
    """
    try:
        # Fetch current user's full document with allocated_access
        user = await users_collection.find_one({"_id": current_user["_id"]})
        if not user:
            raise HTTPException(status_code=401, detail="User not found")
        
        # Get user's allocated access policy
        allocated = user.get("allocated_access", {})
        if not allocated:
            raise HTTPException(
                status_code=400,
                detail="Admin has not configured access policy for this user"
            )
        
        gates_result = {}
        denial_reasons = []
        
        # ────────────────────────────────────────────────────────────────────
        # GATE 1: LOCATION — GPS Haversine distance, hard 500 m boundary
        # ────────────────────────────────────────────────────────────────────
        loc_data = allocated.get("allocated_location", {})
        location_passed, location_details = verify_gate_location(
            user_lat=loc_data.get("latitude"),
            user_lon=loc_data.get("longitude"),
            request_lat=request.current_location.latitude,
            request_lon=request.current_location.longitude,
            allowed_radius_m=loc_data.get("radius_meters", 500),
        )
        
        gates_result["location"] = {
            "passed": location_passed,
            **location_details
        }
        
        if not location_passed:
            distance = location_details["distance_m"]
            radius = location_details["allowed_radius_m"]
            denial_reasons.append(
                f"Location: {distance}m away (max {radius}m)"
            )
        
        # ────────────────────────────────────────────────────────────────────
        # GATE 2: TIME — Timezone-aware time window check
        # ────────────────────────────────────────────────────────────────────
        time_passed, time_details = verify_gate_time(user, request.client_timestamp, getattr(request, "client_timezone", None))
        
        gates_result["time"] = {
            "passed": time_passed,
            **time_details
        }
        
        if not time_passed:
            current_time = time_details.get("current_time", "unknown")
            current_day = time_details.get("current_day", "unknown")
            denial_reasons.append(
                f"Time: not within allocated windows on {current_day} at {current_time}"
            )
        
        # ────────────────────────────────────────────────────────────────────
        # GATE 3: WIFI — SSID verification (case-sensitive)
        # ────────────────────────────────────────────────────────────────────
        allowed_ssids = allocated.get("allocated_wifi_ssids", [])
        wifi_passed, wifi_details = verify_gate_wifi(
            provided_ssid=request.wifi_ssid,
            allowed_ssids=allowed_ssids
        )
        
        gates_result["wifi"] = {
            "passed": wifi_passed,
            **wifi_details
        }
        
        if not wifi_passed:
            denial_reasons.append(
                f"WiFi: network '{request.wifi_ssid}' is not authorized"
            )
        
        # ────────────────────────────────────────────────────────────────────
        # WFH OVERRIDE — Bypass all 3 gates if active
        # ────────────────────────────────────────────────────────────────────
        wfh_active = await check_active_wfh(user, date.fromisoformat(
            request.client_timestamp.split('T')[0]
        ))
        
        if wfh_active:
            # WFH override: mark all gates as passed and clear denial reasons
            for gate in ["location", "time", "wifi"]:
                gates_result[gate]["passed"] = True
                gates_result[gate]["note"] = "WFH override active"
            denial_reasons = []
        
        # ────────────────────────────────────────────────────────────────────
        # FINAL DECISION
        # ────────────────────────────────────────────────────────────────────
        access_granted = len(denial_reasons) == 0
        stream_token = None
        
        if access_granted:
            # Issue 2-minute stream token locked to this file
            stream_token = create_jwt_token(
                {
                    "user_id": str(current_user["_id"]),
                    "file_id": request.file_id,
                    "type": "stream_token",
                    "device_fingerprint": request.device_fingerprint,
                },
                expires_delta=timedelta(minutes=2)
            )
        
        # ────────────────────────────────────────────────────────────────────
        # AUDIT LOG — Always log (success and failures)
        # ────────────────────────────────────────────────────────────────────
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "file_id": request.file_id,
            "action": "access_verify",
            "access_granted": access_granted,
            "gates": gates_result,
            "denial_reasons": denial_reasons,
            "location": {
                "latitude": request.current_location.latitude,
                "longitude": request.current_location.longitude,
            },
            "wifi_ssid": request.wifi_ssid,
            "wfh_override": wfh_active,
            "client_timestamp": request.client_timestamp,
            "device_fingerprint": request.device_fingerprint,
            "timestamp": datetime.utcnow(),
        })
        
        return AccessVerifyResponse(
            access_granted=access_granted,
            stream_token=stream_token,
            gates=gates_result,
            denial_reasons=denial_reasons,
            wfh_override=wfh_active,
        )
    
    except HTTPException:
        raise
    except Exception as e:
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "file_id": request.file_id,
            "action": "access_verify_error",
            "access_granted": False,
            "error": str(e),
            "timestamp": datetime.utcnow(),
        })
        raise HTTPException(status_code=500, detail=f"Verification failed: {str(e)}")


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Upload File
# ══════════════════════════════════════════════════════════════════════════════

@router.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    file_name: str = Query(...),
    file_type: str = Query(...),
    classification: str = Query(...),  # confidential | normal | public
    department: Optional[str] = Query(None),
    allowed_roles: Optional[str] = Query(None),  # comma-separated
    current_user: dict = Depends(get_current_user),
):
    """
    Upload file and encrypt it.
    Returns file document with stream token for viewing.
    """
    try:
        # Read file content
        content = await file.read()
        
        # Encrypt with AES-256-GCM
        encrypted_content, key_material = encrypt_aes_gcm(content)
        
        # Set geofence based on classification
        radius = calculate_geofence_radius(classification)
        
        # Parse allowed roles
        roles_list = [r.strip() for r in allowed_roles.split(",")] if allowed_roles else [current_user["role"]]
        
        # Create file document
        file_doc = {
            "name": file_name,
            "file_type": file_type,
            "mime_type": file.content_type or "application/octet-stream",
            "size_bytes": len(content),
            "classification": classification,
            "owner_id": str(current_user["_id"]),
            "department": department or current_user.get("department"),
            "allowed_roles": roles_list,
            
            # Encryption
            "encrypted_content": encrypted_content,
            "encryption_key_encrypted": key_material,
            
            # Geofence
            "geofence": {
                "latitude": current_user.get("allocated_location", {}).get("latitude", 37.7749),
                "longitude": current_user.get("allocated_location", {}).get("longitude", -122.4194),
                "radius_meters": radius,
            },
            
            # Versioning
            "version": 1,
            "versions": [{
                "version": 1,
                "saved_at": datetime.utcnow(),
                "saved_by": str(current_user["_id"]),
                "size_bytes": len(content),
            }],
            
            # Watermark config
            "watermark_config": {
                "include_user": True,
                "include_timestamp": True,
                "include_classification": True,
            },
            
            # Metadata
            "created_at": datetime.utcnow(),
            "updated_at": datetime.utcnow(),
            "is_deleted": False,
        }
        
        # Insert to MongoDB
        result = await files_collection.insert_one(file_doc)
        
        # Log access
        await log_access(
            current_user["_id"],
            str(result.inserted_id),
            "file_uploaded",
            True,
        )
        
        return {
            "id": str(result.inserted_id),
            "name": file_name,
            "file_type": file_type,
            "classification": classification,
            "size_bytes": len(content),
            "message": "File uploaded successfully",
        }
    
    except Exception as e:
        await log_access(
            current_user["_id"],
            None,
            "file_upload_failed",
            False,
            str(e),
        )
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: List Files
# ══════════════════════════════════════════════════════════════════════════════

@router.get("/list")
async def list_files(
    current_user: dict = Depends(get_current_user),
):
    """
    Get list of files visible to user based on role and permissions.
    Returns metadata only (no content).
    """
    try:
        user_role = current_user.get("role", "employee")
        
        # Build query: user's role is in allowed_roles AND not deleted
        query = {
            "is_deleted": False,
            "allowed_roles": user_role,
        }
        
        # Fetch files
        files = await files_collection.find(query).to_list(None)
        
        # Convert to response format
        response = []
        for f in files:
            response.append({
                "id": str(f["_id"]),
                "name": f.get("name"),
                "type": f.get("file_type"),
                "file_type": f.get("file_type"),
                "mime_type": f.get("mime_type"),
                "size": f.get("size_bytes"),
                "size_bytes": f.get("size_bytes"),
                "classification": f.get("classification"),
                "owner_id": f.get("owner_id"),
                "department": f.get("department"),
                "version": f.get("version"),
                "created_at": f.get("created_at"),
                "updated_at": f.get("updated_at"),
                "modified": f.get("updated_at").strftime("%Y-%m-%d") if f.get("updated_at") else None,
                "owner": f.get("owner_id"),
            })
        
        return response
    
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to list files: {str(e)}")


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Get File Metadata
# ══════════════════════════════════════════════════════════════════════════════

@router.get("/{file_id}/metadata")
async def get_file_metadata(
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Get file metadata without decrypted content.
    Checks role permissions.
    """
    try:
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        # Check role permission
        if file_doc["classification"] == "confidential" and current_user["role"] not in ["admin", "manager"]:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        
        return {
            "id": str(file_doc["_id"]),
            "name": file_doc.get("name"),
            "file_type": file_doc.get("file_type"),
            "size_bytes": file_doc.get("size_bytes"),
            "classification": file_doc.get("classification"),
            "owner_id": file_doc.get("owner_id"),
            "version": file_doc.get("version"),
            "created_at": file_doc.get("created_at"),
            "updated_at": file_doc.get("updated_at"),
        }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Request Access (GPS Gate + Token)
# ══════════════════════════════════════════════════════════════════════════════

@router.post("/{file_id}/request-access")
async def request_file_access(
    file_id: str,
    request: FileAccessRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    FULL SECURITY GATE:
    1. Verify JWT (face_verified must be true)
    2. Check role permissions for file classification
    3. Check geofence (Haversine distance)
    4. Check WFH approval if outside geofence
    5. Check working hours
    6. If ALL pass → issue 2-minute stream token
    7. Log access attempt (regardless of outcome)
    
    Returns: { stream_token, expires_in, file_metadata } or error
    """
    try:
        # 1. Verify face verification
        if not current_user.get("face_verified"):
            await log_access(
                current_user["_id"],
                file_id,
                "file_access_request_denied",
                False,
                "Face verification required",
            )
            raise HTTPException(401, "Face verification required")
        
        # Get file document
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        # 2. Check role permissions
        user_role = current_user.get("role", "employee")
        allowed = file_doc.get("allowed_roles", [])
        
        if user_role not in allowed:
            await log_access(
                current_user["_id"],
                file_id,
                "file_access_request_denied",
                False,
                f"Role '{user_role}' not in allowed roles",
            )
            raise HTTPException(403, "Insufficient role permissions")
        
        # 3. Check geofence (Haversine)
        user_lat = request.current_location.latitude
        user_lon = request.current_location.longitude
        allowed_lat = file_doc["geofence"]["latitude"]
        allowed_lon = file_doc["geofence"]["longitude"]
        allowed_radius = file_doc["geofence"]["radius_meters"]
        
        distance = haversine_distance(user_lat, user_lon, allowed_lat, allowed_lon)
        
        if distance > allowed_radius:
            # 4. Check WFH override
            wfh_approved = await check_wfh_approval(
                current_user["_id"],
                datetime.utcnow().date()
            )
            
            if not wfh_approved:
                await log_access(
                    current_user["_id"],
                    file_id,
                    "file_access_request_denied",
                    False,
                    f"Outside geofence: {int(distance)}m > {allowed_radius}m, no WFH approval",
                    location={
                        "latitude": user_lat,
                        "longitude": user_lon,
                        "distance_from_allowed": int(distance),
                    }
                )
                raise HTTPException(
                    403,
                    f"Outside geofence ({int(distance)}m away). Distance limit: {allowed_radius}m. Request WFH approval."
                )
        
        # 5. Check working hours
        if not await check_working_hours(current_user):
            await log_access(
                current_user["_id"],
                file_id,
                "file_access_request_denied",
                False,
                "Outside working hours",
            )
            raise HTTPException(403, "Access blocked: outside working hours")
        
        # ✅ ALL CHECKS PASSED — Issue stream token (2 minutes)
        stream_token = create_jwt_token(
            {
                "user_id": str(current_user["_id"]),
                "file_id": file_id,
                "type": "stream_token",
                "device_fingerprint": request.device_fingerprint,
            },
            expires_delta=timedelta(minutes=2)
        )
        
        # Log successful access
        await log_access(
            current_user["_id"],
            file_id,
            "file_access_request_approved",
            True,
            None,
            location={
                "latitude": user_lat,
                "longitude": user_lon,
                "distance_from_allowed": int(distance),
            }
        )
        
        return FileAccessTokenResponse(
            stream_token=stream_token,
            expires_in=120,  # 2 minutes
            file_metadata=FileMetadataResponse(
                id=str(file_doc["_id"]),
                name=file_doc.get("name"),
                file_type=file_doc.get("file_type"),
                mime_type=file_doc.get("mime_type"),
                size_bytes=file_doc.get("size_bytes"),
                classification=file_doc.get("classification"),
                owner_id=file_doc.get("owner_id"),
                department=file_doc.get("department"),
                allowed_roles=file_doc.get("allowed_roles"),
                geofence=file_doc.get("geofence"),
                version=file_doc.get("version"),
                created_at=file_doc.get("created_at"),
                updated_at=file_doc.get("updated_at"),
            )
        )
    
    except HTTPException:
        raise
    except Exception as e:
        await log_access(
            current_user["_id"],
            file_id,
            "file_access_request_error",
            False,
            str(e),
        )
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Stream File Content
# ══════════════════════════════════════════════════════════════════════════════

@router.get("/{file_id}/stream")
async def stream_file(
    file_id: str,
    token: str = Query(...),
):
    """
    Stream decrypted file content.
    MUST provide valid 2-minute stream token from request-access endpoint.
    
    This endpoint is called by browser to fetch actual file content.
    Token is validated before returning content.
    """
    try:
        # Verify stream token
        payload = verify_jwt_token(token)
        if not payload or payload.get("type") != "stream_token" or payload.get("file_id") != file_id:
            raise HTTPException(401, "Invalid or expired stream token")
        
        user_id = payload.get("user_id")
        
        # Fetch encrypted file
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            await log_access(user_id, file_id, "file_stream_failed", False, "File not found")
            raise HTTPException(404, "File not found")
        
        # Decrypt content
        encrypted_content = file_doc.get("encrypted_content")
        key_material = file_doc.get("encryption_key_encrypted")
        
        if not encrypted_content:
            await log_access(user_id, file_id, "file_stream_failed", False, "No encrypted content")
            raise HTTPException(500, "File has no content")
        
        try:
            decrypted_content = decrypt_aes_gcm(encrypted_content, key_material)
        except Exception as e:
            await log_access(user_id, file_id, "file_stream_failed", False, f"Decryption error: {str(e)}")
            raise HTTPException(500, "Failed to decrypt file")
        
        # Log successful stream
        await log_access(user_id, file_id, "file_streamed", True)
        
        # Return as stream response
        return StreamingResponse(
            iter([decrypted_content]),
            media_type=file_doc.get("mime_type", "application/octet-stream"),
            headers={
                "Content-Disposition": f"inline; filename={file_doc.get('name')}",
            }
        )
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Save File (Create Version)
# ══════════════════════════════════════════════════════════════════════════════

@router.put("/{file_id}/save")
async def save_file_edits(
    file_id: str,
    modified_content: bytes = File(...),
    current_user: dict = Depends(get_current_user),
):
    """
    Save edits to file. Creates new version and logs the change.
    """
    try:
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        # Encrypt updated content
        encrypted_content, key_material = encrypt_aes_gcm(modified_content)
        
        # Calculate new version
        new_version = (file_doc.get("version", 1) or 1) + 1
        
        # Update document
        new_versions = file_doc.get("versions", [])
        new_versions.append({
            "version": new_version,
            "saved_at": datetime.utcnow(),
            "saved_by": str(current_user["_id"]),
            "size_bytes": len(modified_content),
        })
        
        await files_collection.update_one(
            {"_id": ObjectId(file_id)},
            {
                "$set": {
                    "encrypted_content": encrypted_content,
                    "encryption_key_encrypted": key_material,
                    "version": new_version,
                    "versions": new_versions,
                    "updated_at": datetime.utcnow(),
                    "size_bytes": len(modified_content),
                }
            }
        )
        
        # Log the save
        await log_access(
            current_user["_id"],
            file_id,
            "file_saved",
            True,
            f"Version {new_version} saved",
        )
        
        return {
            "id": file_id,
            "version": new_version,
            "size_bytes": len(modified_content),
            "message": "File saved successfully",
        }
    
    except HTTPException:
        raise
    except Exception as e:
        await log_access(current_user["_id"], file_id, "file_save_failed", False, str(e))
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Get Version History
# ══════════════════════════════════════════════════════════════════════════════

@router.get("/{file_id}/versions")
async def get_file_versions(
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Get version history of a file.
    """
    try:
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        versions = file_doc.get("versions", [])
        return {
            "file_id": file_id,
            "current_version": file_doc.get("version"),
            "versions": [
                {
                    "version": v.get("version"),
                    "saved_at": v.get("saved_at"),
                    "saved_by": v.get("saved_by"),
                    "size_bytes": v.get("size_bytes"),
                }
                for v in versions
            ]
        }
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ══════════════════════════════════════════════════════════════════════════════
# ENDPOINT: Delete File (Soft Delete)
# ══════════════════════════════════════════════════════════════════════════════

@router.delete("/{file_id}")
async def delete_file(
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Soft-delete file (mark as deleted, don't actually remove).
    Admin only.
    """
    try:
        # Check admin role
        if current_user.get("role") != "admin":
            raise HTTPException(403, "Admin access required")
        
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        # Soft delete
        await files_collection.update_one(
            {"_id": ObjectId(file_id)},
            {
                "$set": {
                    "is_deleted": True,
                    "deleted_at": datetime.utcnow(),
                }
            }
        )
        
        # Log deletion
        await log_access(
            current_user["_id"],
            file_id,
            "file_deleted",
            True,
        )
        
        return {"message": f"File {file_id} deleted"}
    
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))