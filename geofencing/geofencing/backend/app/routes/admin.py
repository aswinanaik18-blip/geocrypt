from fastapi import APIRouter, HTTPException, Depends, status, UploadFile, File, Form, Query
from fastapi.responses import StreamingResponse
from bson import ObjectId, errors
from datetime import datetime, timedelta
from typing import List, Optional
from pydantic import BaseModel, Field
import mimetypes

from app.database import (
    users_collection,
    access_logs_collection,
    files_collection,
    work_from_home_requests_collection,
)
from app.models import User, AddEmployeeRequest, EditEmployeeRequest
from app.utils import hash_password, encrypt_file, decrypt_file
from app.routes.auth import get_current_user

router = APIRouter(prefix="/admin", tags=["Admin"])


# --------------------------------------------------
# PYDANTIC MODELS
# --------------------------------------------------

class WiFiAllocationRequest(BaseModel):
    wifi_ssids: List[str] = Field(..., description="List of WiFi SSID names to allocate")


class UpdateFileRolesRequest(BaseModel):
    allowed_roles: List[str] = Field(
        ..., description='Roles that can access this file, e.g. ["employee","admin"]'
    )


# --------------------------------------------------
# ADMIN DASHBOARD
# --------------------------------------------------

@router.get("/dashboard")
async def admin_dashboard(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    total_employees = await users_collection.count_documents({"role": "employee"})
    active_employees = await users_collection.count_documents({
        "role": "employee", "is_active": True
    })
    encrypted_files = await files_collection.count_documents({"is_encrypted": True})
    pending_requests_count = await work_from_home_requests_collection.count_documents(
        {"approved": False}
    )

    recent_logs = []
    async for log in access_logs_collection.find().sort("timestamp", -1).limit(10):
        recent_logs.append({
            "action":    log.get("action"),
            "timestamp": log.get("timestamp"),
            "success":   log.get("success"),
            "reason":    log.get("reason"),
        })

    pending_requests = []
    async for req in work_from_home_requests_collection.find({"approved": False}):
        employee = await users_collection.find_one({"_id": ObjectId(req["employee_id"])})
        if employee:
            pending_requests.append({
                "id":            str(req["_id"]),
                "employee_name": employee.get("name", employee.get("email")),
                "reason":        req.get("reason"),
                "start_date":    req.get("start_date"),
                "end_date":      req.get("end_date"),
                "requested_at":  req.get("requested_at"),
            })

    return {
        "total_employees":        total_employees,
        "active_employees":       active_employees,
        "encrypted_files":        encrypted_files,
        "pending_requests":       pending_requests,
        "pending_requests_count": pending_requests_count,
        "recent_logs":            recent_logs,
    }


# --------------------------------------------------
# ADD EMPLOYEE
# --------------------------------------------------

@router.post("/add-employee", status_code=status.HTTP_201_CREATED)
async def add_employee(
    payload: AddEmployeeRequest,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    if await users_collection.find_one({"email": payload.email}):
        raise HTTPException(status_code=400, detail="Employee already exists")

    wifi_ssids = [s.strip() for s in (payload.allocated_wifi_ssids or []) if s.strip()]
    time_windows = [w.dict() for w in payload.allocated_time_windows] if payload.allocated_time_windows else [
        {"days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "start_time": "09:00", "end_time": "18:00", "timezone": "UTC"}
    ]
    allocated_access = {
        "allocated_location": payload.allocated_location.dict(),
        "location_name": payload.location_name or "HQ",
        "allocated_wifi_ssids": wifi_ssids,
        "allocated_time_windows": time_windows,
        "wfh_periods": [],
    }

    user_doc = {
        "email":                  payload.email,
        "password_hash":          hash_password(payload.password),
        "role":                   "employee",
        "name":                   payload.name.strip(),
        "phone":                  payload.phone.strip(),
        "allocated_access":       allocated_access,
        "is_active":              True,
        "work_from_home_allowed": False,
        "timezone":               "UTC",
        "created_at":             datetime.utcnow(),
    }

    result = await users_collection.insert_one(user_doc)
    return {
        "message":          "Employee created successfully",
        "employee_id":      str(result.inserted_id),
        "allocated_access": allocated_access,
    }


# --------------------------------------------------
# LIST EMPLOYEES
# --------------------------------------------------

@router.get("/employees")
async def list_employees(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    employees = await users_collection.find({"role": "employee"}).to_list(1000)
    return [{
        "id":                     str(emp["_id"]),
        "email":                  emp.get("email"),
        "name":                   emp.get("name"),
        "phone":                  emp.get("phone"),
        "is_active":              emp.get("is_active", True),
        "work_from_home_allowed": emp.get("work_from_home_allowed", False),
    } for emp in employees]


# --------------------------------------------------
# GET SINGLE EMPLOYEE
# --------------------------------------------------

@router.get("/employee/{employee_id}")
async def get_employee(
    employee_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        employee = await users_collection.find_one(
            {"_id": ObjectId(employee_id), "role": "employee"}
        )
    except errors.InvalidId:
        raise HTTPException(status_code=400, detail="Invalid employee ID")

    if not employee:
        raise HTTPException(status_code=404, detail="Employee not found")

    allocated_access = employee.get("allocated_access", {})

    # Backward compatibility: rebuild from legacy flat fields if needed
    if not allocated_access and (
        employee.get("allocated_wifi_ssid") or
        employee.get("allocated_location") or
        employee.get("allocated_time_start")
    ):
        allocated_access = {
            "allocated_location": employee.get("allocated_location", {}),
            "allocated_wifi_ssids": (
                [employee["allocated_wifi_ssid"]]
                if employee.get("allocated_wifi_ssid") else []
            ),
            "allocated_time_windows": [
                {
                    "days":       ["Mon", "Tue", "Wed", "Thu", "Fri"],
                    "start_time": employee.get("allocated_time_start", "09:00"),
                    "end_time":   employee.get("allocated_time_end",   "18:00"),
                    "timezone":   employee.get("timezone", "UTC"),
                }
            ] if employee.get("allocated_time_start") else [],
            "wfh_periods": [],
        }

    return {
        "id":                     str(employee["_id"]),
        "name":                   employee.get("name"),
        "email":                  employee.get("email"),
        "phone":                  employee.get("phone"),
        "allocated_access":       allocated_access,
        "is_active":              employee.get("is_active", True),
        "work_from_home_allowed": employee.get("work_from_home_allowed", False),
    }


# --------------------------------------------------
# EDIT EMPLOYEE
# --------------------------------------------------

@router.put("/edit-employee/{employee_id}")
async def edit_employee(
    employee_id: str,
    payload: EditEmployeeRequest,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(employee_id)
    except errors.InvalidId:
        raise HTTPException(status_code=400, detail="Invalid employee ID")

    update_data = {}
    payload_dict = payload.dict(exclude_none=True)

    for k, v in payload_dict.items():
        if k == "allocated_access" and v is not None:
            # Flatten nested Pydantic objects to plain dicts
            def _to_plain(obj):
                if hasattr(obj, "dict"):
                    return {kk: _to_plain(vv) for kk, vv in obj.dict(exclude_none=True).items()}
                if isinstance(obj, list):
                    return [_to_plain(i) for i in obj]
                return obj
            update_data["allocated_access"] = _to_plain(v)
        elif v is not None:
            update_data[k] = v.dict(exclude_none=True) if hasattr(v, "dict") else v

    if not update_data:
        raise HTTPException(status_code=400, detail="No fields provided for update")

    result = await users_collection.update_one(
        {"_id": obj_id, "role": "employee"},
        {"$set": update_data},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Employee not found")

    return {"message": "Employee updated successfully"}


# --------------------------------------------------
# DEACTIVATE EMPLOYEE
# --------------------------------------------------

@router.delete("/employee/{employee_id}")
async def deactivate_employee(
    employee_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        result = await users_collection.update_one(
            {"_id": ObjectId(employee_id), "role": "employee"},
            {"$set": {"is_active": False}},
        )
    except errors.InvalidId:
        raise HTTPException(status_code=400, detail="Invalid employee ID")

    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Employee not found")

    return {"message": "Employee deactivated successfully"}


# --------------------------------------------------
# LIST FILES
# --------------------------------------------------

@router.get("/files")
async def list_files(current_user: dict = Depends(get_current_user)):
    """List all files with metadata (no encrypted content)."""
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    file_list = []
    async for f in files_collection.find():
        file_list.append({
            "_id":            str(f["_id"]),
            "filename":       f.get("filename"),
            "encryption_alg": f.get("encryption_alg", "x25519"),
            "owner_id":       f.get("owner_id"),
            "allowed_roles":  f.get("allowed_roles", []),
            "is_encrypted":   f.get("is_encrypted", True),
            "created_at":     f.get("created_at"),
            "size_bytes":     len(f.get("encrypted_content", b"")),
        })

    return {
        "success":     True,
        "total_files": len(file_list),
        "files": sorted(file_list, key=lambda x: x["created_at"] or "", reverse=True),
    }


# --------------------------------------------------
# UPLOAD FILE  (with correct allowed_roles)
# --------------------------------------------------

@router.post("/upload-file", status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    allowed_roles: str = Form(
        default="employee,admin",
        description='Comma-separated roles, e.g. "employee,admin"',
    ),
    current_user: dict = Depends(get_current_user),
):
    """
    Upload, encrypt and store a file.

    Sets allowed_roles so the triple-gate check in /employee/access-file
    can find this file for employees.

    Form fields:
        file          – file to upload (multipart)
        allowed_roles – comma-separated roles (default: "employee,admin")
    """
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    roles = [r.strip() for r in allowed_roles.split(",") if r.strip()]
    if not roles:
        roles = ["employee", "admin"]

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    try:
        # encrypt_file(bytes) → (blob: bytes, key_str: str, alg: str)
        encrypted_blob, key_str, alg = encrypt_file(content)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Encryption failed: {exc}")

    doc = {
        "filename":          file.filename,
        "encrypted_content": encrypted_blob,
        "encryption_key":    key_str,
        "encryption_alg":    alg,
        "owner_id":          str(current_user["_id"]),
        "allowed_roles":     roles,          # ← required for employee gate check
        "is_encrypted":      True,
        "created_at":        datetime.utcnow(),
        "size_bytes":        len(content),
    }

    result = await files_collection.insert_one(doc)

    return {
        "success":        True,
        "message":        f"'{file.filename}' uploaded and encrypted",
        "file_id":        str(result.inserted_id),
        "filename":       file.filename,
        "encryption_alg": alg,
        "allowed_roles":  roles,
        "size_bytes":     len(content),
    }


# --------------------------------------------------
# UPDATE FILE ROLES  (fix existing files)
# --------------------------------------------------

@router.put("/file/{file_id}/roles")
async def update_file_roles(
    file_id: str,
    payload: UpdateFileRolesRequest,
    current_user: dict = Depends(get_current_user),
):
    """Update allowed_roles on an existing file (fixes legacy files with no roles)."""
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(file_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid file ID")

    result = await files_collection.update_one(
        {"_id": obj_id},
        {"$set": {"allowed_roles": payload.allowed_roles}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="File not found")

    return {
        "success":       True,
        "file_id":       file_id,
        "allowed_roles": payload.allowed_roles,
    }


# --------------------------------------------------
# DELETE FILE
# --------------------------------------------------

@router.delete("/file/{file_id}")
async def delete_file(
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Permanently delete a file."""
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(file_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid file ID")

    result = await files_collection.delete_one({"_id": obj_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="File not found")

    return {"success": True, "message": "File deleted", "file_id": file_id}


# --------------------------------------------------
# WFH — APPROVE / REJECT
# --------------------------------------------------

@router.post("/approve-wfh/{request_id}")
async def approve_wfh(
    request_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        # Fetch the request first so we can propagate dates to the user document
        wfh_req = await work_from_home_requests_collection.find_one(
            {"_id": ObjectId(request_id), "approved": False}
        )
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid request ID")

    if not wfh_req:
        raise HTTPException(status_code=404, detail="WFH request not found or already approved")

    now = datetime.utcnow()

    # 1. Mark the request as approved
    await work_from_home_requests_collection.update_one(
        {"_id": ObjectId(request_id)},
        {"$set": {
            "approved":    True,
            "approved_at": now,
            "admin_id":    str(current_user["_id"]),
        }},
    )

    # 2. Update user document — set work_from_home_allowed AND push WFH period
    #    so the triple-gate check (_check_active_wfh) correctly bypasses all gates.
    employee_id = wfh_req.get("employee_id")
    start_date  = wfh_req.get("start_date")
    end_date    = wfh_req.get("end_date")

    wfh_period = {
        "start_date":   start_date,
        "end_date":     end_date,
        "approved_by":  str(current_user["_id"]),
        "approved_at":  now,
        "request_id":   str(wfh_req["_id"]),
    }

    try:
        await users_collection.update_one(
            {"_id": ObjectId(employee_id)},
            {
                "$set":  {"work_from_home_allowed": True},
                "$push": {"allocated_access.wfh_periods": wfh_period},
            },
        )
    except Exception as exc:
        # Log but don't fail — request is already marked approved
        print(f"[WFH] Warning: could not update user document for {employee_id}: {exc}")

    await access_logs_collection.insert_one({
        "user_id":    employee_id,
        "action":     "wfh_approved",
        "timestamp":  now,
        "success":    True,
        "admin_id":   str(current_user["_id"]),
        "wfh_period": wfh_period,
    })

    return {"message": "Work-from-home request approved", "employee_id": employee_id}


@router.post("/reject-wfh/{request_id}")
async def reject_wfh(
    request_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        result = await work_from_home_requests_collection.delete_one(
            {"_id": ObjectId(request_id), "approved": False}
        )
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid request ID")

    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="WFH request not found")

    return {"message": "Work-from-home request rejected"}


# --------------------------------------------------
# ACCESS LOGS
# --------------------------------------------------

@router.get("/access-logs")
async def get_access_logs(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    logs = []
    async for log in access_logs_collection.find().sort("timestamp", -1):
        user = file = None
        try:
            user = await users_collection.find_one({"_id": ObjectId(log.get("user_id"))})
        except Exception:
            pass
        try:
            file = await files_collection.find_one({"_id": ObjectId(log.get("file_id"))})
        except Exception:
            pass

        logs.append({
            "id":         str(log["_id"]),
            "user_email": user.get("email") if user else "Unknown",
            "filename":   file.get("filename") if file else "N/A",
            "action":     log.get("action"),
            "success":    log.get("success"),
            "reason":     log.get("reason"),
            "location":   log.get("location"),
            "wifi_ssid":  log.get("wifi_ssid"),
            "timestamp":  log.get("timestamp"),
        })

    return logs


# --------------------------------------------------
# SYSTEM SETTINGS
# --------------------------------------------------

@router.get("/settings")
async def get_system_settings(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)

    return {
        "total_users":  await users_collection.count_documents({}),
        "total_files":  await files_collection.count_documents({}),
        "access_logs":  await access_logs_collection.count_documents({}),
        "active_today": await access_logs_collection.count_documents(
            {"timestamp": {"$gte": today_start}}
        ),
    }


@router.post("/settings/reset-logs")
async def reset_access_logs(current_user: dict = Depends(get_current_user)):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    result = await access_logs_collection.delete_many({})
    return {
        "message":      "Access logs cleared successfully",
        "deleted_logs": result.deleted_count,
    }


# --------------------------------------------------
# ACCESS POLICY MANAGEMENT
# --------------------------------------------------

@router.get("/users/{user_id}/access-policy")
async def get_user_access_policy(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        user = await users_collection.find_one({"_id": ObjectId(user_id)})
    except errors.InvalidId:
        raise HTTPException(status_code=400, detail="Invalid user ID")

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    return user.get("allocated_access", {
        "location_name": "HQ",
        "allocated_location": {"latitude": 0, "longitude": 0, "radius_meters": 500},
        "allocated_time_windows": [{
            "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
            "start_time": "09:00", "end_time": "18:00",
            "timezone": user.get("timezone", "UTC"),
        }],
        "allocated_wifi_ssids": [],
        "wfh_periods": [],
    })


@router.put("/users/{user_id}/access-policy")
async def update_user_access_policy(
    user_id: str,
    policy_update: dict,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(user_id)
    except errors.InvalidId:
        raise HTTPException(status_code=400, detail="Invalid user ID")

    user = await users_collection.find_one({"_id": obj_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.get("role") != "employee":
        raise HTTPException(status_code=400, detail="Can only configure policy for employees")

    allocated_access = policy_update.get("allocated_access", {})
    if not allocated_access.get("allocated_location"):
        raise HTTPException(status_code=400, detail="Location required")
    if not allocated_access.get("allocated_time_windows"):
        raise HTTPException(status_code=400, detail="At least one time window required")

    result = await users_collection.update_one(
        {"_id": obj_id},
        {"$set": {"allocated_access": allocated_access, "updated_at": datetime.utcnow()}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="User not found")

    await access_logs_collection.insert_one({
        "admin_id":  str(current_user["_id"]),
        "user_id":   user_id,
        "action":    "access_policy_updated",
        "success":   True,
        "policy":    allocated_access,
        "timestamp": datetime.utcnow(),
    })

    return {"message": "Access policy updated successfully", "policy": allocated_access}


# --------------------------------------------------
# WIFI ALLOCATION
# --------------------------------------------------

@router.get("/employee/{employee_id}/wifi-config")
async def get_employee_wifi_config(
    employee_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        employee = await users_collection.find_one(
            {"_id": ObjectId(employee_id), "role": "employee"}
        )
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid employee ID")

    if not employee:
        raise HTTPException(status_code=404, detail="Employee not found")

    allocated_access  = employee.get("allocated_access", {})
    new_format_ssids  = allocated_access.get("allocated_wifi_ssids", [])
    old_format_ssid   = employee.get("allocated_wifi_ssid")

    return {
        "employee_id":         str(employee["_id"]),
        "email":               employee.get("email"),
        "name":                employee.get("name"),
        "using_new_format":    bool(new_format_ssids),
        "using_old_format":    bool(old_format_ssid and not new_format_ssids),
        "allocated_wifi_ssids": (
            new_format_ssids if new_format_ssids
            else ([old_format_ssid] if old_format_ssid else [])
        ),
        "note": (
            "Update to new format" if old_format_ssid and not new_format_ssids
            else "Properly configured"
        ),
    }


@router.post("/employee/{employee_id}/allocate-wifi")
async def allocate_wifi_to_employee(
    employee_id: str,
    payload: WiFiAllocationRequest,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(employee_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid employee ID")

    wifi_ssids = [s.strip() for s in payload.wifi_ssids if s.strip()]
    if not wifi_ssids:
        raise HTTPException(status_code=400, detail="At least one WiFi SSID required")

    employee = await users_collection.find_one({"_id": obj_id, "role": "employee"})
    if not employee:
        raise HTTPException(status_code=404, detail="Employee not found")

    allocated_access = employee.get("allocated_access") or {
        "allocated_location":     {"latitude": 0, "longitude": 0, "radius_meters": 500},
        "allocated_wifi_ssids":   [],
        "allocated_time_windows": [{
            "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
            "start_time": "09:00", "end_time": "18:00", "timezone": "UTC",
        }],
        "wfh_periods": [],
    }
    allocated_access["allocated_wifi_ssids"] = wifi_ssids

    result = await users_collection.update_one(
        {"_id": obj_id},
        {"$set": {"allocated_access": allocated_access}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Failed to update employee")

    await access_logs_collection.insert_one({
        "admin_id":  str(current_user["_id"]),
        "user_id":   employee_id,
        "action":    "wifi_networks_allocated",
        "success":   True,
        "details":   {"allocated_ssids": wifi_ssids, "employee_email": employee.get("email")},
        "timestamp": datetime.utcnow(),
    })

    return {
        "message":              f"WiFi allocated to {employee.get('email')}",
        "employee_id":          employee_id,
        "email":                employee.get("email"),
        "allocated_wifi_ssids": wifi_ssids,
    }


# --------------------------------------------------
# WFH OVERRIDE APPROVAL
# --------------------------------------------------

@router.post("/users/{user_id}/wfh-approve")
async def approve_wfh_override(
    user_id: str,
    start_date: str,
    end_date: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(user_id)
        start  = datetime.fromisoformat(start_date).date()
        end    = datetime.fromisoformat(end_date).date()
    except (errors.InvalidId, ValueError):
        raise HTTPException(status_code=400, detail="Invalid ID or date format (YYYY-MM-DD)")

    if start > end:
        raise HTTPException(status_code=400, detail="Start date must be before end date")

    wfh_period = {
        "start_date":  start,
        "end_date":    end,
        "approved_by": str(current_user["_id"]),
        "approved_at": datetime.utcnow(),
    }

    result = await users_collection.update_one(
        {"_id": obj_id},
        {"$push": {"allocated_access.wfh_periods": wfh_period}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="User not found")

    await access_logs_collection.insert_one({
        "admin_id":   str(current_user["_id"]),
        "user_id":    user_id,
        "action":     "wfh_period_approved",
        "wfh_period": wfh_period,
        "timestamp":  datetime.utcnow(),
    })

    return {
        "message":    "WFH approval period granted",
        "wfh_period": {"start_date": start.isoformat(), "end_date": end.isoformat()},
    }


# --------------------------------------------------
# ACCESS AUDIT PER USER
# --------------------------------------------------

@router.get("/access-audit/{user_id}")
async def get_user_access_audit(
    user_id: str,
    current_user: dict = Depends(get_current_user),
):
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    audit_logs = []
    async for log in access_logs_collection.find(
        {"user_id": user_id, "action": "access_verify"}
    ).sort("timestamp", -1).limit(100):
        audit_logs.append({
            "timestamp":      log.get("timestamp"),
            "file_id":        log.get("file_id"),
            "access_granted": log.get("access_granted"),
            "denial_reasons": log.get("denial_reasons", []),
            "gates":          log.get("gates", {}),
            "location":       log.get("location"),
            "wifi_ssid":      log.get("wifi_ssid"),
            "wfh_override":   log.get("wfh_override"),
        })

    return {
        "user_id":       user_id,
        "total_attempts": len(audit_logs),
        "audit_logs":    audit_logs,
    }



# --------------------------------------------------
# STREAM FILE  (admin direct access — no triple gate)
# --------------------------------------------------

@router.get("/stream-file/{file_id}")
async def admin_stream_file(
    file_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Decrypt and stream a file for admin preview. No gate checks."""
    if current_user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")

    try:
        obj_id = ObjectId(file_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid file ID")

    file_doc = await files_collection.find_one({"_id": obj_id})
    if not file_doc:
        raise HTTPException(status_code=404, detail="File not found")

    encrypted_content = file_doc.get("encrypted_content") or file_doc.get("encrypted_content")
    encryption_key    = file_doc.get("encryption_key")
    encryption_alg    = file_doc.get("encryption_alg", "x25519")
    # Also support aes_gcm variant from file_management.py uploads
    aes_key_material  = file_doc.get("encryption_key_encrypted")

    if not encrypted_content:
        raise HTTPException(status_code=500, detail="No encrypted content found")

    try:
        if aes_key_material:
            # Uploaded via file_management.py (AES-GCM)
            from app.crypto.aes_gcm import decrypt_aes_gcm
            decrypted = decrypt_aes_gcm(encrypted_content, aes_key_material)
        else:
            # Uploaded via admin upload-file (X25519 / Kyber)
            decrypted = decrypt_file(encrypted_content, encryption_key, encryption_alg)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Decryption failed: {e}")

    filename = file_doc.get("filename") or file_doc.get("name") or "file"
    mime_type = file_doc.get("mime_type") or mimetypes.guess_type(filename)[0] or "application/octet-stream"

    await access_logs_collection.insert_one({
        "user_id":   str(current_user["_id"]),
        "file_id":   file_id,
        "action":    "admin_file_stream",
        "success":   True,
        "timestamp": datetime.utcnow(),
    })

    return StreamingResponse(
        iter([decrypted]),
        media_type=mime_type,
        headers={"Content-Disposition": f"inline; filename={filename}"},
    )


# --------------------------------------------------
# END OF ADMIN ROUTES
# --------------------------------------------------