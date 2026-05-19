from fastapi import APIRouter, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from bson import ObjectId
from datetime import datetime, timedelta
import os
import smtplib
from email.mime.text import MIMEText
from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".env"))

from app.database import users_collection, otp_collection, access_logs_collection, face_embeddings_collection
from app.models import LoginRequest, OTPVerifyRequest, ResendOTPRequest
from app.utils import (
    verify_password,
    generate_otp,
    create_jwt_token,
    verify_jwt_token,
    hash_password,
)
from app.services.wifi_service import WiFiService

router = APIRouter(prefix="/auth", tags=["Auth"])
security = HTTPBearer()

OTP_EXPIRY_SECONDS = int(os.getenv("OTP_EXPIRY_SECONDS", "300"))

# ======================================================
# OTP EMAIL
# ======================================================

def send_otp_email(email: str, otp: str):
    smtp_user = os.getenv("EMAIL_USERNAME")
    smtp_pass = os.getenv("EMAIL_PASSWORD")

    # Dev mode fallback
    if not smtp_user or not smtp_pass:
        print(f"[DEV MODE] OTP for {email}: {otp}")
        return

    msg = MIMEText(f"Your GeoCrypt login OTP is: {otp}\n\nValid for 5 minutes.")
    msg["Subject"] = "GeoCrypt Login OTP"
    msg["From"] = smtp_user
    msg["To"] = email

    with smtplib.SMTP("smtp.gmail.com", 587) as server:
        server.starttls()
        server.login(smtp_user, smtp_pass)
        server.sendmail(smtp_user, email, msg.as_string())


# ======================================================
# AUTH DEPENDENCY (SINGLE SOURCE OF TRUTH)
# ======================================================

async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
):
    payload = verify_jwt_token(credentials.credentials)

    if not payload or "user_id" not in payload:
        raise HTTPException(status_code=401, detail="Invalid token")

    # Block temp tokens (issued after OTP, before face verification)
    if payload.get("requires_face") or payload.get("otp_verified") and not payload.get("face_verified"):
        raise HTTPException(
            status_code=401,
            detail="Face verification required. Please complete face verification to continue.",
        )

    try:
        user_id = ObjectId(payload["user_id"])
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    user = await users_collection.find_one({"_id": user_id})

    if not user:
        raise HTTPException(status_code=401, detail="User not found")

    return user


# ======================================================
# LOGIN → SEND OTP
# ======================================================

@router.post("/login")
async def login(request: LoginRequest):
    user = await users_collection.find_one({"email": request.email})

    if not user or not verify_password(request.password, user["password_hash"]):
        await access_logs_collection.insert_one({
            "user_id": str(user["_id"]) if user else "unknown",
            "action": "login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": "Invalid credentials",
        })
        raise HTTPException(status_code=401, detail="Invalid credentials")

    # ── ADMIN: skip OTP, go directly to face verification ─────────────────
    if user.get("role") == "admin":
        user_face = await face_embeddings_collection.find_one({"user_id": str(user["_id"])})

        if user_face:
            # Admin has a registered face — issue temp token requiring face
            temp_token = create_jwt_token({
                "user_id": str(user["_id"]),
                "email": user["email"],
                "requires_face": True,
                "otp_verified": True,   # treat admin password as equivalent
            })
            await access_logs_collection.insert_one({
                "user_id": str(user["_id"]),
                "action": "admin_login_face_required",
                "timestamp": datetime.utcnow(),
                "success": True,
            })
            return {
                "temp_token": temp_token,
                "message": "Password verified. Please complete face verification.",
                "requires_face_verification": True,
                "skip_otp": True,
                "user": {
                    "id": str(user["_id"]),
                    "email": user["email"],
                    "name": user.get("name", ""),
                    "role": user["role"],
                },
            }
        else:
            # Admin hasn't registered face yet — issue full token and warn
            token = create_jwt_token({
                "user_id": str(user["_id"]),
                "email": user["email"],
            })
            await access_logs_collection.insert_one({
                "user_id": str(user["_id"]),
                "action": "admin_login",
                "timestamp": datetime.utcnow(),
                "success": True,
                "reason": "No face registered — full token issued",
            })
            return {
                "token": token,
                "message": "Login successful. Please register your face for enhanced security.",
                "requires_face_verification": False,
                "skip_otp": True,
                "user": {
                    "id": str(user["_id"]),
                    "email": user["email"],
                    "name": user.get("name", ""),
                    "role": user["role"],
                },
            }

    # ── EMPLOYEE: send OTP as before ──────────────────────────────────────
    # Invalidate previous OTPs
    await otp_collection.update_many(
        {"email": request.email, "used": False},
        {"$set": {"used": True}},
    )

    otp_plain = generate_otp()
    otp_hash = hash_password(otp_plain)
    expires_at = datetime.utcnow() + timedelta(seconds=OTP_EXPIRY_SECONDS)

    await otp_collection.insert_one({
        "email": request.email,
        "otp_hash": otp_hash,
        "expires_at": expires_at,
        "used": False,
    })

    send_otp_email(request.email, otp_plain)

    return {"message": "OTP sent to email", "skip_otp": False}


# ======================================================
# VERIFY OTP → ISSUE JWT (FIXED)
# ======================================================

@router.post("/verify-otp")
async def verify_otp(request: OTPVerifyRequest):
    # Find the most recent unused OTP for this email
    otp_doc = await otp_collection.find_one(
        {
            "email": request.email,
            "used": False,
            "expires_at": {"$gt": datetime.utcnow()},
        },
        sort=[("expires_at", -1)],
    )

    # Better error messages for debugging
    if not otp_doc:
        # Check if OTP exists but expired or used
        expired_otp = await otp_collection.find_one(
            {"email": request.email, "used": False},
            sort=[("expires_at", -1)],
        )
        
        if expired_otp:
            if expired_otp["expires_at"] <= datetime.utcnow():
                raise HTTPException(
                    status_code=401,
                    detail="OTP has expired. Please request a new OTP."
                )
        
        used_otp = await otp_collection.find_one(
            {"email": request.email},
            sort=[("expires_at", -1)],
        )
        
        if used_otp and used_otp.get("used", False):
            raise HTTPException(
                status_code=401,
                detail="OTP has already been used. Please request a new OTP."
            )
        
        raise HTTPException(
            status_code=401,
            detail="No valid OTP found. Please request a new OTP from the login page."
        )

    # Verify OTP password
    otp_valid = verify_password(str(request.otp), otp_doc["otp_hash"])
    
    if not otp_valid:
        # Log failed attempt for security
        user = await users_collection.find_one({"email": request.email})
        await access_logs_collection.insert_one({
            "user_id": str(user["_id"]) if user else "unknown",
            "action": "otp_verification",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": "Invalid OTP code",
        })
        raise HTTPException(
            status_code=401,
            detail="Invalid OTP code. Please check the code and try again, or request a new OTP."
        )

    # Mark OTP as used BEFORE processing (prevent reuse)
    await otp_collection.update_one(
        {"_id": otp_doc["_id"]},
        {"$set": {"used": True}},
    )

    user = await users_collection.find_one({"email": request.email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await access_logs_collection.insert_one({
        "user_id": str(user["_id"]),
        "action": "otp_verified",
        "timestamp": datetime.utcnow(),
        "success": True,
    })

    # Check if user has registered a face
    user_face = await face_embeddings_collection.find_one({"user_id": str(user["_id"])})
    has_registered_face = user_face is not None

    # If user has registered face, require face verification
    if has_registered_face:
        # Return temporary JWT token that requires face verification
        temp_token = create_jwt_token({
            "user_id": str(user["_id"]),
            "email": user["email"],
            "requires_face": True,  # Flag to indicate face verification is required
            "otp_verified": True,
        })

        return {
            "temp_token": temp_token,
            "message": "OTP verified. Face verification required to complete login.",
            "requires_face_verification": True,
            "user": {
                "id": str(user["_id"]),
                "email": user["email"],
                "name": user.get("name", ""),
                "role": user["role"],
            },
        }
    else:
        # No face registered yet, issue full token (user must register face first)
        token = create_jwt_token({
            "user_id": str(user["_id"]),
            "email": user["email"],
        })

        return {
            "token": token,
            "message": "OTP verified. Login successful. Please register your face to enhance security.",
            "requires_face_verification": False,
            "user": {
                "id": str(user["_id"]),
                "email": user["email"],
                "name": user.get("name", ""),
                "role": user["role"],
            },
        }


# ======================================================
# RESEND OTP
# ======================================================

@router.post("/resend-otp")
async def resend_otp(request: ResendOTPRequest):
    user = await users_collection.find_one({"email": request.email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await otp_collection.update_many(
        {"email": request.email, "used": False},
        {"$set": {"used": True}},
    )

    otp_plain = generate_otp()
    otp_hash = hash_password(otp_plain)
    expires_at = datetime.utcnow() + timedelta(seconds=OTP_EXPIRY_SECONDS)

    await otp_collection.insert_one({
        "email": request.email,
        "otp_hash": otp_hash,
        "expires_at": expires_at,
        "used": False,
    })

    send_otp_email(request.email, otp_plain)

    await access_logs_collection.insert_one({
        "user_id": str(user["_id"]),
        "action": "resend_otp",
        "timestamp": datetime.utcnow(),
        "success": True,
    })

    return {"message": "OTP resent successfully"}


# ======================================================
# WIFI SSID DETECTION
# ======================================================

@router.get("/wifi-ssid")
async def get_wifi_ssid(current_user: dict = Depends(get_current_user)):
    """
    Get the currently connected WiFi SSID.
    Requires authentication.
    """
    ssid = WiFiService.get_connected_ssid()
    return {"ssid": ssid}
