"""
Admin Face Management Routes

Endpoints for admins to manage employee face registrations:
- Register employee face
- Update face registration
- Delete face registration
- Get registration status
"""

from fastapi import APIRouter, HTTPException, Depends, status
from app.models import FaceRegistrationRequest
from app.routes.auth import get_current_user
from app.services.face_registration_service import (
    register_face,
    update_face_registration,
    delete_face_registration,
    get_face_registration_status,
)
from app.database import users_collection
from datetime import datetime
from app.database import access_logs_collection
from bson import ObjectId

router = APIRouter(prefix="/admin/face", tags=["Face Management"])


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register_employee_face(
    payload: FaceRegistrationRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Register a face for an employee.
    
    Requirements:
    - Current user must be admin
    - At least 5 images required
    - Each image must contain exactly one face
    
    Access Control:
    - Admin only
    """
    # Check admin role
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admins can register faces"
        )
    
    try:
        # Get employee details - convert user_id to ObjectId
        try:
            user_id_obj = ObjectId(payload.user_id)
        except Exception:
            raise HTTPException(
                status_code=400,
                detail="Invalid user ID format"
            )
        
        employee = await users_collection.find_one({"_id": user_id_obj})
        
        if not employee:
            raise HTTPException(
                status_code=404,
                detail="Employee not found"
            )
        
        # Register face
        result = await register_face(
            user_id=payload.user_id,
            user_email=employee["email"],
            base64_images=payload.images
        )
        
        # Log successful registration
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "face_registration",
            "target_user_id": str(payload.user_id),
            "timestamp": datetime.utcnow(),
            "success": True,
            "reason": f"Registered face for {employee['email']}",
        })
        
        return result
    
    except ValueError as e:
        # Log failed registration
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "face_registration",
            "target_user_id": str(payload.user_id),
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": str(e),
        })
        
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )
    
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Face registration failed: {str(e)}"
        )


@router.put("/update/{user_id}")
async def update_employee_face(
    user_id: str,
    payload: FaceRegistrationRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Update an employee's face registration with new images.
    
    Requirements:
    - Current user must be admin
    - At least 5 new images required
    """
    # Check admin role
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admins can update faces"
        )
    
    try:
        result = await update_face_registration(
            user_id=user_id,
            base64_images=payload.images
        )
        
        # Log successful update
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "face_update",
            "target_user_id": user_id,
            "timestamp": datetime.utcnow(),
            "success": True,
        })
        
        return result
    
    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )
    
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Face update failed: {str(e)}"
        )


@router.delete("/delete/{user_id}")
async def delete_employee_face(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Delete an employee's face registration.
    
    Requirements:
    - Current user must be admin
    """
    # Check admin role
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admins can delete faces"
        )
    
    try:
        result = await delete_face_registration(user_id=user_id)
        
        # Log deletion
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "face_deletion",
            "target_user_id": user_id,
            "timestamp": datetime.utcnow(),
            "success": True,
        })
        
        return result
    
    except ValueError as e:
        raise HTTPException(
            status_code=404,
            detail=str(e)
        )
    
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Face deletion failed: {str(e)}"
        )


@router.get("/status/{user_id}")
async def get_face_status(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Get face registration status for an employee.
    
    Requirements:
    - Current user must be admin OR the employee themselves
    """
    # Check permissions
    is_admin = current_user.get("role") == "admin"
    is_self = str(current_user["_id"]) == user_id
    
    if not is_admin and not is_self:
        raise HTTPException(
            status_code=403,
            detail="You can only check your own face status"
        )
    
    try:
        status_info = await get_face_registration_status(user_id=user_id)
        return status_info
    
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Failed to retrieve status: {str(e)}"
        )

@router.post("/register-admin", status_code=status.HTTP_201_CREATED)
async def register_admin_face(
    payload: FaceRegistrationRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Register face for an admin (self-registration or admin registering another admin).
    
    Requirements:
    - Current user must be admin
    - At least 5 images required
    - Each image must contain exactly one face
    
    Access Control:
    - Admin only
    - Can register own face or another admin's face
    """
    # Check admin role
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admins can register admin faces"
        )
    
    # Verify the target user exists and is an admin
    try:
        # Convert user_id to ObjectId
        try:
            user_id_obj = ObjectId(payload.user_id)
        except Exception:
            raise HTTPException(
                status_code=400,
                detail="Invalid user ID format"
            )
        
        target_user = await users_collection.find_one({"_id": user_id_obj})
        
        if not target_user:
            raise HTTPException(
                status_code=404,
                detail="User not found"
            )
        
        if target_user.get("role") != "admin":
            raise HTTPException(
                status_code=403,
                detail="Can only register face for admin users using this endpoint"
            )
        
        # Register face
        result = await register_face(
            user_id=payload.user_id,
            user_email=target_user["email"],
            base64_images=payload.images
        )
        
        print(f"[ADMIN FACE] Registration result: {result}")
        
        # Log successful registration
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "admin_face_registration",
            "target_user_id": str(payload.user_id),
            "timestamp": datetime.utcnow(),
            "success": True,
            "reason": f"Registered face for admin {target_user['email']}",
        })
        
        return {
            **result,
            "message": "Admin face registered successfully"
        }
    
    except ValueError as e:
        # Log failed registration
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "admin_face_registration",
            "target_user_id": str(payload.user_id),
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": str(e),
        })
        
        raise HTTPException(
            status_code=400,
            detail=str(e)
        )
    
    except HTTPException:
        raise
    
    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Admin face registration failed: {str(e)}"
        )