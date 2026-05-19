"""
Face Registration Service

Handles face registration workflow:
- Validate images
- Extract embeddings
- Average embeddings
- Store in database
"""

import base64
import numpy as np
from typing import List, Optional, Dict
from app.services.face_model_loader import batch_extract_embeddings
from app.services.similarity_service import (
    average_embeddings,
    check_for_duplicates,
    NORMAL_THRESHOLD
)
from app.database import face_embeddings_collection
from datetime import datetime
from bson import ObjectId


MIN_IMAGES_REQUIRED = 5
DUPLICATE_CHECK_THRESHOLD = 0.75


async def register_face(
    user_id: str,
    user_email: str,
    base64_images: List[str]
) -> Dict:
    """
    Register a user's face using multiple images.
    
    Workflow:
    1. Decode images
    2. Extract embeddings
    3. Average embeddings
    4. Check for duplicates
    5. Store in database
    
    Args:
        user_id: MongoDB user ID
        user_email: User email for logging
        base64_images: List of base64-encoded images
    
    Returns:
        Result dict with status and message
    
    Raises:
        ValueError: If validation fails
    """
    
    # Validate image count
    if len(base64_images) < MIN_IMAGES_REQUIRED:
        raise ValueError(
            f"Minimum {MIN_IMAGES_REQUIRED} images required, got {len(base64_images)}"
        )
    
    print(f"[FACE] Registering face for user {user_email} ({len(base64_images)} images)")
    
    # Step 1: Decode images
    image_data_list = []
    for idx, base64_img in enumerate(base64_images):
        try:
            # Remove data URI prefix if present
            if "," in base64_img:
                base64_img = base64_img.split(",")[1]
            
            # Decode base64
            image_bytes = base64.b64decode(base64_img)
            image_data_list.append(image_bytes)
            
            print(f"[FACE] Decoded image {idx + 1}/{len(base64_images)}")
        
        except Exception as e:
            raise ValueError(f"Failed to decode image {idx + 1}: {str(e)}")
    
    # Step 2: Extract embeddings from all images
    embeddings = batch_extract_embeddings(image_data_list)
    
    # Check if any embeddings were extracted
    valid_embeddings = [e for e in embeddings if e is not None]
    
    if len(valid_embeddings) < MIN_IMAGES_REQUIRED:
        raise ValueError(
            f"Could not extract valid embeddings from {len(valid_embeddings)} images. "
            f"Minimum {MIN_IMAGES_REQUIRED} valid images required."
        )
    
    print(f"[FACE] Extracted {len(valid_embeddings)} valid embeddings")
    
    # Step 3: Average embeddings
    final_embedding = average_embeddings(valid_embeddings)
    
    if final_embedding is None:
        raise ValueError("Failed to average embeddings")
    
    print(f"[FACE] Created averaged embedding (dim={len(final_embedding)})")
    
    # Step 4: Check for duplicates
    existing_embeddings = []
    async for doc in face_embeddings_collection.find({}, {'embedding': 1, 'user_id': 1}):
        existing_embeddings.append({
            'user_id': doc['user_id'],
            'embedding': np.array(doc['embedding'], dtype=np.float32)
        })
    
    duplicate_user = check_for_duplicates(
        final_embedding,
        existing_embeddings,
        DUPLICATE_CHECK_THRESHOLD
    )
    
    if duplicate_user:
        raise ValueError(
            f"Face already registered for another user. "
            f"This may be a duplicate registration attempt."
        )
    
    # Step 5: Store in database
    embedding_list = final_embedding.tolist()
    
    try:
        result = await face_embeddings_collection.update_one(
            {"user_id": str(user_id)},
            {
                "$set": {
                    "user_id": str(user_id),
                    "user_email": user_email,
                    "embedding": embedding_list,
                    "embedding_dim": len(embedding_list),
                    "source_images_count": len(image_data_list),
                    "valid_embeddings_count": len(valid_embeddings),
                    "created_at": datetime.utcnow(),
                    "updated_at": datetime.utcnow(),
                }
            },
            upsert=True
        )
        
        # Verify the write was successful
        if result.matched_count == 0 and result.upserted_id is None:
            raise ValueError("Failed to store face embedding in database")
        
        print(f"[FACE] Face registration successful for {user_email} (matched={result.matched_count}, upserted_id={result.upserted_id})")
    
    except Exception as e:
        print(f"[FACE ERROR] Failed to store face in database: {str(e)}")
        raise ValueError(f"Database storage failed: {str(e)}")
    
    return {
        "status": "success",
        "message": f"Face registered successfully with {len(image_data_list)} images",
        "user_id": str(user_id),
        "embedding_dimension": len(embedding_list),
        "valid_images_used": len(valid_embeddings),
    }


async def update_face_registration(
    user_id: str,
    base64_images: List[str]
) -> Dict:
    """
    Update an existing face registration with new images.
    
    Args:
        user_id: MongoDB user ID
        base64_images: List of new base64-encoded images
    
    Returns:
        Result dict
    """
    user_doc = await face_embeddings_collection.find_one({"user_id": str(user_id)})
    
    if not user_doc:
        raise ValueError(f"No face registration found for user {user_id}")
    
    # Re-register with new images
    user_email = user_doc.get("user_email", "unknown")
    
    return await register_face(user_id, user_email, base64_images)


async def delete_face_registration(user_id: str) -> Dict:
    """
    Delete a user's face registration.
    
    Args:
        user_id: MongoDB user ID
    
    Returns:
        Result dict
    """
    result = await face_embeddings_collection.delete_one({"user_id": str(user_id)})
    
    if result.deleted_count == 0:
        raise ValueError(f"No face registration found for user {user_id}")
    
    print(f"[FACE] Face registration deleted for user {user_id}")
    
    return {
        "status": "success",
        "message": f"Face registration deleted",
        "user_id": str(user_id),
    }


async def get_face_registration_status(user_id: str) -> Dict:
    """
    Get the status of a user's face registration.
    
    Args:
        user_id: MongoDB user ID
    
    Returns:
        Status dict
    """
    doc = await face_embeddings_collection.find_one({"user_id": str(user_id)})
    
    if not doc:
        return {
            "registered": False,
            "user_id": str(user_id),
        }
    
    return {
        "registered": True,
        "user_id": str(user_id),
        "created_at": doc.get("created_at"),
        "updated_at": doc.get("updated_at"),
        "source_images_count": doc.get("source_images_count"),
        "embedding_dimension": doc.get("embedding_dim"),
    }
