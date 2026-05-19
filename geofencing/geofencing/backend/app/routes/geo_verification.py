"""
Geo-fencing and location verification routes.

Endpoints:
- POST /api/geo/verify-location - Verify user is within geofence for file access
- GET /api/geo/get-location-context - Get location context info
- POST /api/geo/set-employee-geofence - Set geofence for an employee's access
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from bson import ObjectId
from datetime import datetime
from pydantic import BaseModel, Field
from typing import Optional

from app.database import (
    files_collection,
    access_logs_collection,
    users_collection,
)
from app.models import LocationData
from app.routes.auth import get_current_user
from app.services.geo_verification_service import (
    verify_location,
    calculate_geofence_radius,
    get_location_context,
)

router = APIRouter(prefix="/api/geo", tags=["Geo-Fencing"])


class AllowedLocationData(BaseModel):
    employee_id: Optional[str] = None
    file_id: Optional[str] = None
    latitude: float
    longitude: float
    radius_meters: Optional[int] = Field(default=500, description="Geofence radius in meters")


@router.post("/verify-location")
async def verify_user_location(
    location: LocationData,
    file_id: str = Query(...),
    current_user: dict = Depends(get_current_user),
):
    """
    Verify if user's current location is within geofence for file access.
    
    Query Parameters:
    - file_id: ID of file to access
    
    Body (LocationData):
    - latitude: Current latitude
    - longitude: Current longitude
    - radius_meters: Reference radius in meters (optional)
    """
    try:
        # Get file document
        file_doc = await files_collection.find_one({"_id": ObjectId(file_id)})
        if not file_doc:
            raise HTTPException(status_code=404, detail="File not found")
        
        # Check if file has geofence restrictions
        allowed_location = file_doc.get("allowed_location", {})
        
        if not allowed_location or "latitude" not in allowed_location:
            # File has no geofence - allow access
            return {
                "status": "allowed",
                "reason": "No geofence restriction",
                "file_id": file_id,
            }
        
        # Geofence radius is always 500 m — the admin-configured hard limit.
        # calculate_geofence_radius() is no longer used for access decisions.
        radius_meters = 500
        
        # Verify location (function returns distance in meters)
        is_within, message, distance_meters = verify_location(
            location.latitude,
            location.longitude,
            allowed_location["latitude"],
            allowed_location["longitude"],
            radius_meters,
        )
        
        # Log verification attempt
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "file_id": file_id,
            "action": "location_verification",
            "timestamp": datetime.utcnow(),
            "success": is_within,
            "location": {
                "latitude": location.latitude,
                "longitude": location.longitude,
                "radius_meters": location.radius_meters
            },
            "distance_meters": distance_meters,
            "allowed_radius_meters": radius_meters,
        })
        
        if is_within:
            return {
                "status": "allowed",
                "reason": message,
                "file_id": file_id,
                "distance_meters": distance_meters,
                "required_radius_meters": radius_meters,
            }
        else:
            raise HTTPException(status_code=403, detail=message)
    
    except HTTPException:
        raise
    except Exception as e:
        print(f"[GEO-VERIFY] Error: {e}")
        raise HTTPException(status_code=500, detail="Location verification failed")


@router.get("/get-location-context")
async def get_location_info(
    latitude: float = Query(...),
    longitude: float = Query(...),
    current_user: dict = Depends(get_current_user),
):
    """
    Get contextual information about a location.
    
    Query Parameters:
    - latitude: Location latitude
    - longitude: Location longitude
    """
    try:
        context = get_location_context(latitude, longitude)
        
        return {
            "location": context,
            "timestamp": datetime.utcnow(),
        }
    except Exception as e:
        print(f"[GEO-CONTEXT] Error: {e}")
        raise HTTPException(status_code=500, detail="Failed to get location context")


@router.post("/set-employee-geofence")
async def set_employee_geofence(
    data: AllowedLocationData,
    current_user: dict = Depends(get_current_user),
):
    """
    Set or update geofence location for an employee.
    Only admin can set employee geofence.
    
    Body:
    - employee_id: ID of employee to update
    - latitude: Center latitude
    - longitude: Center longitude
    - radius_meters: Allowed radius in meters (optional, default: 500m)
    """
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    
    try:
        employee_id = data.employee_id
        if not employee_id:
            raise HTTPException(status_code=400, detail="employee_id required")
        
        # Validate employee exists
        try:
            emp_obj_id = ObjectId(employee_id)
        except:
            raise HTTPException(status_code=400, detail="Invalid employee ID")
        
        employee = await users_collection.find_one(
            {"_id": emp_obj_id, "role": "employee"}
        )
        if not employee:
            raise HTTPException(status_code=404, detail="Employee not found")
        
        # Use provided radius or default
        radius_meters = data.radius_meters or 500
        
        # Update employee with geofence location
        result = await users_collection.update_one(
            {"_id": emp_obj_id},
            {
                "$set": {
                    "allocated_location": {
                        "latitude": data.latitude,
                        "longitude": data.longitude,
                        "radius_meters": radius_meters,
                    },
                    "updated_at": datetime.utcnow(),
                    "updated_by": str(current_user["_id"]),
                }
            },
        )
        
        if result.modified_count == 0:
            raise HTTPException(status_code=500, detail="Failed to update geofence")
        
        # Log update
        await access_logs_collection.insert_one({
            "user_id": str(current_user["_id"]),
            "action": "employee_geofence_updated",
            "timestamp": datetime.utcnow(),
            "success": True,
            "employee_id": employee_id,
            "geofence": {
                "latitude": data.latitude,
                "longitude": data.longitude,
                "radius_meters": radius_meters,
            },
        })
        
        return {
            "status": "success",
            "message": "Employee geofence updated successfully",
            "employee_id": employee_id,
            "geofence": {
                "latitude": data.latitude,
                "longitude": data.longitude,
                "radius_meters": radius_meters,
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        print(f"[GEO-SET] Error: {e}")
        raise HTTPException(status_code=500, detail="Failed to set geofence")


@router.get("/employee-geofence/{employee_id}")
async def get_employee_geofence(
    employee_id: str,
    current_user: dict = Depends(get_current_user),
):
    """
    Get current geofence status for an employee.
    Admin only.
    """
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    
    try:
        try:
            emp_obj_id = ObjectId(employee_id)
        except:
            raise HTTPException(status_code=400, detail="Invalid employee ID")
        
        employee = await users_collection.find_one(
            {"_id": emp_obj_id, "role": "employee"}
        )
        if not employee:
            raise HTTPException(status_code=404, detail="Employee not found")
        
        allocated_location = employee.get("allocated_location")
        
        if not allocated_location:
            return {
                "employee_id": employee_id,
                "has_geofence": False,
                "geofence": None,
            }
        
        return {
            "employee_id": employee_id,
            "has_geofence": True,
            "geofence": {
                "latitude": allocated_location.get("latitude"),
                "longitude": allocated_location.get("longitude"),
                "radius_meters": allocated_location.get("radius_meters", 500),
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        print(f"[GEO-STATUS] Error: {e}")
        raise HTTPException(status_code=500, detail="Failed to get geofence status")