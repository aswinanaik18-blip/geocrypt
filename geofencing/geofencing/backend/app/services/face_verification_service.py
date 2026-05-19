"""
Face Verification Service

Handles face verification workflow:
- Extract embedding from login image
- Compare with stored embeddings
- Find best match
- Authenticate user
"""

import base64
import numpy as np
from typing import Optional, Dict
from datetime import datetime
from app.services.face_model_loader import extract_face_embedding
from app.services.similarity_service import (
    find_best_match,
    rank_matches,
    NORMAL_THRESHOLD
)
from app.database import face_embeddings_collection, users_collection, access_logs_collection


async def verify_face_login(base64_image: str) -> Dict:
    """
    Verify a user based on their face during login.
    
    Workflow:
    1. Decode image
    2. Extract embedding
    3. Retrieve stored embeddings from database
    4. Find best match
    5. If similarity >= threshold, authenticate
    6. Log the attempt
    
    Args:
        base64_image: Base64-encoded login image
    
    Returns:
        Authentication result dict
    
    Raises:
        ValueError: If image processing fails
    """
    
    print("[FACE] Starting face verification login")
    
    # Step 1: Decode image
    try:
        if "," in base64_image:
            base64_image = base64_image.split(",")[1]
        
        image_bytes = base64.b64decode(base64_image)
    except Exception as e:
        raise ValueError(f"Failed to decode image: {str(e)}")
    
    # Step 2: Extract embedding
    try:
        login_embedding = extract_face_embedding(image_bytes)
        
        if login_embedding is None:
            raise ValueError("No face detected in login image")
        
        print("[FACE] Extracted login embedding")
    
    except Exception as e:
        await access_logs_collection.insert_one({
            "action": "face_login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": f"Failed to extract embedding: {str(e)}",
        })
        raise
    
    # Step 3: Retrieve stored embeddings
    stored_faces = []
    async for doc in face_embeddings_collection.find({}, {'user_id': 1, 'embedding': 1}):
        stored_faces.append({
            'user_id': doc['user_id'],
            'embedding': np.array(doc['embedding'], dtype=np.float32)
        })
    
    if not stored_faces:
        print("[FACE] No registered faces in database")
        await access_logs_collection.insert_one({
            "action": "face_login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": "No registered faces found",
        })
        return {
            "status": "failed",
            "message": "No registered faces found in system",
            "confidence": 0.0
        }
    
    print(f"[FACE] Comparing against {len(stored_faces)} stored faces")
    
    # Step 4: Find best match
    match = find_best_match(login_embedding, stored_faces, threshold=NORMAL_THRESHOLD)
    
    if not match:
        # Log failure and return ranked matches for debugging
        ranked = rank_matches(login_embedding, stored_faces, top_k=3)
        
        print(f"[FACE] No match found (threshold: {NORMAL_THRESHOLD})")
        print(f"[FACE] Top matches: {ranked}")
        
        await access_logs_collection.insert_one({
            "action": "face_login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": f"Face not recognized (best match: {ranked[0]['similarity']:.3f} < {NORMAL_THRESHOLD})",
            "best_similarity": ranked[0]['similarity'] if ranked else 0.0,
        })
        
        return {
            "status": "failed",
            "message": "Face not recognized",
            "confidence": ranked[0]['similarity'] if ranked else 0.0,
            "top_match": ranked[0] if ranked else None,
        }
    
    # Step 5: Authenticate user
    matched_user_id = match['user_id']
    confidence = match['similarity']
    
    print(f"[FACE] Match found - User: {matched_user_id}, Confidence: {confidence:.3f}")
    
    # Retrieve user details
    user = await users_collection.find_one({"_id": matched_user_id})
    
    if not user:
        await access_logs_collection.insert_one({
            "action": "face_login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": f"User not found for matched face",
        })
        return {
            "status": "failed",
            "message": "Matched face user not found",
        }
    
    if not user.get("is_active", True):
        await access_logs_collection.insert_one({
            "user_id": str(user["_id"]),
            "action": "face_login",
            "timestamp": datetime.utcnow(),
            "success": False,
            "reason": "User is inactive",
        })
        return {
            "status": "failed",
            "message": "User account is inactive",
        }
    
    # Log success
    await access_logs_collection.insert_one({
        "user_id": str(user["_id"]),
        "action": "face_login",
        "timestamp": datetime.utcnow(),
        "success": True,
        "confidence": confidence,
        "reason": f"Face authentication successful",
    })
    
    print(f"[FACE] Authentication successful for {user['email']}")
    
    return {
        "status": "success",
        "message": "Face authentication successful",
        "user_id": str(user["_id"]),
        "email": user["email"],
        "name": user.get("name", ""),
        "role": user.get("role", "employee"),
        "confidence": confidence,
    }


async def verify_face_with_user_id(
    user_id: str,
    base64_image: str
) -> Dict:
    """
    Verify a specific user's face (used for verification after identifying)
    
    Args:
        user_id: MongoDB user ID to verify against
        base64_image: Base64-encoded image
    
    Returns:
        Verification result
    """
    
    print(f"[FACE] Verifying face for user {user_id}")
    
    # Get stored embedding
    stored_doc = await face_embeddings_collection.find_one({"user_id": str(user_id)})
    
    if not stored_doc:
        return {
            "status": "failed",
            "message": "User has no registered face",
        }
    
    # Decode image
    try:
        if "," in base64_image:
            base64_image = base64_image.split(",")[1]
        
        image_bytes = base64.b64decode(base64_image)
    except Exception as e:
        raise ValueError(f"Failed to decode image: {str(e)}")
    
    # Extract embedding
    try:
        login_embedding = extract_face_embedding(image_bytes)
        
        if login_embedding is None:
            return {
                "status": "failed",
                "message": "No face detected in image",
            }
    
    except Exception as e:
        raise ValueError(f"Failed to extract embedding: {str(e)}")
    
    # Compare embeddings
    from app.services.similarity_service import cosine_similarity
    
    stored_embedding = np.array(stored_doc['embedding'], dtype=np.float32)
    similarity = cosine_similarity(login_embedding, stored_embedding)
    
    success = similarity >= NORMAL_THRESHOLD
    
    print(f"[FACE] Verification similarity: {similarity:.3f} (threshold: {NORMAL_THRESHOLD})")
    
    return {
        "status": "success" if success else "failed",
        "message": "Face verified" if success else "Face does not match",
        "similarity": similarity,
        "user_id": str(user_id),
    }
