"""
Face Login Routes

Endpoints for face-based authentication:
- Face login
- Face verification after OTP
- Get face login status
"""

from fastapi import APIRouter, HTTPException, status, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from app.models import FaceLoginRequest
from app.services.face_verification_service import verify_face_login
from datetime import datetime
from app.database import access_logs_collection, users_collection, face_embeddings_collection
from app.utils import create_jwt_token, verify_jwt_token
from bson import ObjectId
import asyncio
import base64
import numpy as np
from app.services.face_model_loader import extract_face_embedding
from app.services.similarity_service import find_best_match, NORMAL_THRESHOLD

router = APIRouter(prefix="/auth/face", tags=["Face Authentication"])
security = HTTPBearer()


@router.post("/verify-after-otp", status_code=status.HTTP_200_OK)
async def verify_face_after_otp(
    payload: FaceLoginRequest,
    credentials: HTTPAuthorizationCredentials = Depends(security),
):
    """
    Verify face after OTP verification to complete login.
    
    This endpoint is called after successful OTP verification.
    It validates the temporary OTP token and face image, then issues a full JWT token.
    
    Request Headers:
    - Authorization: Bearer <temp_token_from_otp_verification>
    
    Request Body:
    {
        "image": "base64_encoded_image"
    }
    
    Success Response:
    {
        "status": "success",
        "message": "Face verified successfully",
        "user_id": "...",
        "email": "...",
        "name": "...",
        "role": "admin|employee",
        "confidence": 0.95,
        "token": "JWT_TOKEN"
    }
    """
    
    try:
        print("[FACE-OTP] Received face verification after OTP")
        
        # Verify the temporary token
        payload_data = verify_jwt_token(credentials.credentials)
        
        if not payload_data:
            print("[FACE-OTP] Invalid or expired token")
            raise HTTPException(status_code=401, detail="Invalid or expired token")
        
        if "user_id" not in payload_data:
            print("[FACE-OTP] Token missing user_id")
            raise HTTPException(status_code=401, detail="Invalid token format")
        
        # Check that token is for OTP flow (requires_face flag)
        if not payload_data.get("requires_face"):
            print(f"[FACE-OTP] Token does not have requires_face flag. Token data: {payload_data}")
            raise HTTPException(
                status_code=400,
                detail="Invalid token. Please complete OTP verification first."
            )
        
        user_id_str = payload_data["user_id"]
        email = payload_data["email"]
        
        # Convert user_id string to ObjectId
        try:
            user_id = ObjectId(user_id_str)
        except Exception as e:
            print(f"[FACE-OTP] Invalid user_id format: {user_id_str}")
            raise HTTPException(status_code=401, detail="Invalid user ID format")
        
        # Get user details
        user = await users_collection.find_one({"_id": user_id})
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        
        # Step 1: Decode and extract embedding from face image
        try:
            face_image = payload.image
            if "," in face_image:
                face_image = face_image.split(",")[1]
            
            image_bytes = base64.b64decode(face_image)
        except Exception as e:
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification_otp",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Failed to decode image: {str(e)}",
            })
            raise HTTPException(
                status_code=400,
                detail=f"Failed to decode face image: {str(e)}"
            )
        
        # Step 2: Extract embedding
        try:
            login_embedding = extract_face_embedding(image_bytes)
            
            if login_embedding is None:
                raise HTTPException(
                    status_code=400,
                    detail="No face detected in image"
                )
            
            print("[FACE-OTP] Extracted face embedding")
        
        except HTTPException:
            raise
        except Exception as e:
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification_otp",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Failed to extract embedding: {str(e)}",
            })
            raise HTTPException(
                status_code=400,
                detail=f"Failed to process face image: {str(e)}"
            )
        
        # Step 3: Get stored embedding for this user
        stored_face = await face_embeddings_collection.find_one({"user_id": user_id_str})
        
        if not stored_face:
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification_otp",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": "No registered face found for user",
            })
            raise HTTPException(
                status_code=403,
                detail="No registered face found. Please register your face first."
            )
        
        # Step 4: Compare embeddings
        stored_embedding = np.array(stored_face["embedding"], dtype=np.float32)
        similarity = np.dot(login_embedding, stored_embedding) / (
            np.linalg.norm(login_embedding) * np.linalg.norm(stored_embedding)
        )
        
        print(f"[FACE-OTP] Face similarity score: {similarity:.4f}")
        
        # Step 5: Check if similarity threshold is met
        if similarity < NORMAL_THRESHOLD:
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification_otp",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Face not recognized (similarity: {similarity:.4f})",
            })
            raise HTTPException(
                status_code=403,
                detail=f"Face verification failed. Confidence too low. Please try again."
            )
        
        # Step 6: Issue full JWT token
        token = create_jwt_token({
            "user_id": user_id_str,
            "email": email,
            "face_verified": True,
            "otp_verified": True,
        })
        
        # Log successful verification
        await access_logs_collection.insert_one({
            "user_id": user_id_str,
            "action": "face_verification_otp",
            "timestamp": datetime.utcnow(),
            "success": True,
            "reason": f"Face verified (similarity: {similarity:.4f})",
        })
        
        print(f"[FACE-OTP] Face verification successful for {email}")
        
        return {
            "status": "success",
            "message": "Face verified successfully. Login complete.",
            "user_id": user_id_str,
            "email": email,
            "name": user.get("name", ""),
            "role": user["role"],
            "confidence": float(similarity),
            "token": token,
        }
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Face verification after OTP failed: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Face verification error: {str(e)}"
        )



@router.post("/verify", status_code=status.HTTP_200_OK)
async def verify_face(
    payload: FaceLoginRequest,
    credentials: HTTPAuthorizationCredentials = Depends(security),
):
    """
    Verify face using temporary OTP token or face image alone.
    
    This is an alias for verify-after-otp that accepts requests from the 
    FaceVerification.js component. It validates the temporary token and face image,
    then issues a full JWT token.
    
    Request Headers:
    - Authorization: Bearer <temp_token_from_otp_verification>
    
    Request Body:
    {
        "image": "base64_encoded_image",
        "email": "user@example.com"  (optional - for debugging)
    }
    
    Success Response:
    {
        "status": "success",
        "message": "Face verified successfully",
        "user_id": "...",
        "email": "...",
        "name": "...",
        "role": "admin|employee",
        "confidence": 0.95,
        "token": "JWT_TOKEN"
    }
    """
    
    try:
        print("[FACE-VERIFY] Received face verification request")
        print(f"[FACE-VERIFY] Authorization header present: {credentials.credentials is not None}")
        
        # Verify the temporary token
        payload_data = verify_jwt_token(credentials.credentials)
        
        if not payload_data:
            print("[FACE-VERIFY] Invalid or expired token")
            raise HTTPException(status_code=401, detail="Invalid or expired token")
        
        if "user_id" not in payload_data:
            print("[FACE-VERIFY] Token missing user_id")
            raise HTTPException(status_code=401, detail="Invalid token format")
        
        # Check that token is for OTP flow (requires_face flag)
        if not payload_data.get("requires_face"):
            print(f"[FACE-VERIFY] Token does not have requires_face flag. Token data: {payload_data}")
            raise HTTPException(
                status_code=400,
                detail="Invalid token. Please complete OTP verification first."
            )
        
        user_id_str = payload_data["user_id"]
        email = payload_data["email"]
        
        # Convert user_id string to ObjectId
        try:
            user_id = ObjectId(user_id_str)
        except Exception as e:
            print(f"[FACE-VERIFY] Invalid user_id format: {user_id_str}")
            raise HTTPException(status_code=401, detail="Invalid user ID format")
        
        # Get user details
        user = await users_collection.find_one({"_id": user_id})
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        
        # Step 1: Decode and extract embedding from face image
        try:
            face_image = payload.image
            if "," in face_image:
                face_image = face_image.split(",")[1]
            
            image_bytes = base64.b64decode(face_image)
            print("[FACE-VERIFY] Image decoded successfully")
        except Exception as e:
            print(f"[FACE-VERIFY] Image decode error: {str(e)}")
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Failed to decode image: {str(e)}",
            })
            raise HTTPException(
                status_code=400,
                detail=f"Failed to decode face image: {str(e)}"
            )
        
        # Step 2: Extract embedding
        try:
            login_embedding = extract_face_embedding(image_bytes)
            
            if login_embedding is None:
                print("[FACE-VERIFY] No face detected")
                raise HTTPException(
                    status_code=400,
                    detail="No face detected in image"
                )
            
            print("[FACE-VERIFY] Face embedding extracted successfully")
        
        except HTTPException:
            raise
        except Exception as e:
            print(f"[FACE-VERIFY] Embedding extraction error: {str(e)}")
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Failed to extract embedding: {str(e)}",
            })
            raise HTTPException(
                status_code=400,
                detail=f"Failed to process face image: {str(e)}"
            )
        
        # Step 3: Get stored embedding for this user
        stored_face = await face_embeddings_collection.find_one({"user_id": user_id_str})
        
        if not stored_face:
            print(f"[FACE-VERIFY] No registered face found for user {user_id_str}")
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": "No registered face found for user",
            })
            raise HTTPException(
                status_code=403,
                detail="No registered face found. Please register your face first."
            )
        
        # Step 4: Compare embeddings
        stored_embedding = np.array(stored_face["embedding"], dtype=np.float32)
        similarity = np.dot(login_embedding, stored_embedding) / (
            np.linalg.norm(login_embedding) * np.linalg.norm(stored_embedding)
        )
        
        print(f"[FACE-VERIFY] Face similarity score: {similarity:.4f} (threshold: {NORMAL_THRESHOLD})")
        
        # Step 5: Check if similarity threshold is met
        if similarity < NORMAL_THRESHOLD:
            print(f"[FACE-VERIFY] Face verification failed - low confidence")
            await access_logs_collection.insert_one({
                "user_id": user_id_str,
                "action": "face_verification",
                "timestamp": datetime.utcnow(),
                "success": False,
                "reason": f"Face not recognized (similarity: {similarity:.4f})",
            })
            raise HTTPException(
                status_code=403,
                detail=f"Face verification failed. Confidence too low. Please try again."
            )
        
        # Step 6: Issue full JWT token
        token = create_jwt_token({
            "user_id": user_id_str,
            "email": email,
            "face_verified": True,
            "otp_verified": True,
        })
        
        # Log successful verification
        await access_logs_collection.insert_one({
            "user_id": user_id_str,
            "action": "face_verification",
            "timestamp": datetime.utcnow(),
            "success": True,
            "reason": f"Face verified (similarity: {similarity:.4f})",
        })
        
        print(f"[FACE-VERIFY] Face verification successful for {email}")
        
        return {
            "status": "success",
            "message": "Face verified successfully",
            "user_id": user_id_str,
            "email": email,
            "name": user.get("name", ""),
            "role": user["role"],
            "confidence": float(similarity),
            "token": token,
        }
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Face verification failed: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Face verification error: {str(e)}"
        )


@router.post("/login", status_code=status.HTTP_200_OK)
async def face_login(payload: FaceLoginRequest):
    """
    Authenticate user using face recognition.
    
    Workflow:
    1. Extract embedding from image
    2. Compare with stored embeddings
    3. Find best match
    4. If match found and confidence >= threshold, authenticate
    
    Request:
    {
        "image": "base64_encoded_image"
    }
    
    Success Response:
    {
        "status": "success",
        "message": "Face authentication successful",
        "user_id": "...",
        "email": "...",
        "name": "...",
        "role": "admin|employee",
        "confidence": 0.95,
        "token": "JWT_TOKEN"
    }
    
    Failure Response:
    {
        "status": "failed",
        "message": "Face not recognized",
        "confidence": 0.45
    }
    """
    
    try:
        print("[FACE-AUTH] Received face login request")
        
        # Verify face
        result = await verify_face_login(payload.image)
        
        if result["status"] == "failed":
            raise HTTPException(
                status_code=403,
                detail=result.get("message", "Face authentication failed")
            )
        
        # Generate JWT token
        token = create_jwt_token({
            "user_id": result["user_id"],
            "email": result["email"],
            "face_authenticated": True,
        })
        
        result["token"] = token
        
        print(f"[FACE-AUTH] Authentication successful for {result['email']}")
        
        return result
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Face login failed: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Face authentication error: {str(e)}"
        )


@router.get("/status")
async def get_face_login_status():
    """
    Check if face authentication is available.
    
    Returns service status information.
    """
    return {
        "status": "available",
        "message": "Face authentication service is running",
        "features": [
            "face_login",
            "face_registration",
            "face_verification",
        ]
    }
