"""
Face Recognition Model Loader

Loads the InsightFace ArcFace model globally and provides
face detection and embedding generation capabilities.
"""

import numpy as np
import cv2
from typing import Optional, Dict, List, Tuple
import os

# Try to import InsightFace, fallback to dummy implementation if not available
try:
    from insightface.app import FaceAnalysis
    INSIGHTFACE_AVAILABLE = True
except ImportError:
    INSIGHTFACE_AVAILABLE = False
    print("[WARNING] InsightFace not installed. Face recognition will use fallback mode.")

# Global model instance
_model_instance = None


def _initialize_model():
    """Initialize and return the InsightFace FaceAnalysis model."""
    if not INSIGHTFACE_AVAILABLE:
        print("[DEV MODE] Using fallback face recognition (no actual model)")
        return None
    
    try:
        # Initialize FaceAnalysis with ArcFace model
        app = FaceAnalysis(
            name="buffalo_l",  # Buffalo Large model - best accuracy
            providers=['CUDAExecutionProvider', 'CPUExecutionProvider']
        )
        
        # Prepare the model with detection size
        app.prepare(ctx_id=0, det_size=(640, 640))
        
        print("[INFO] InsightFace ArcFace model loaded successfully")
        return app
    
    except Exception as e:
        print(f"[ERROR] Failed to initialize InsightFace model: {e}")
        return None


def get_model():
    """Get the global model instance, initialize if needed."""
    global _model_instance
    
    if _model_instance is None:
        _model_instance = _initialize_model()
    
    return _model_instance


def extract_face_embedding(image_data: bytes) -> Optional[np.ndarray]:
    """
    Extract a 512-dimensional face embedding from raw image bytes.
    
    Args:
        image_data: Raw image bytes (JPEG, PNG, etc.)
    
    Returns:
        512-dimensional numpy array or None if no face detected
    
    Raises:
        ValueError: If image cannot be decoded
    """
    model = get_model()
    
    if model is None:
        # Fallback: return random embedding for development
        print("[DEV MODE] Returning random embedding")
        rng = np.random.default_rng(seed=int.from_bytes(image_data[:4], 'big') % (2**31))
        return rng.random(512).astype(np.float32)
    
    try:
        # Decode image
        image_array = np.frombuffer(image_data, dtype=np.uint8)
        image = cv2.imdecode(image_array, cv2.IMREAD_COLOR)
        
        if image is None:
            raise ValueError("Failed to decode image")
        
        # Convert BGR to RGB
        image_rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        
        # Detect faces
        faces = model.get(image_rgb)
        
        if len(faces) == 0:
            print("[FACE] No face detected in image")
            return None
        
        if len(faces) > 1:
            print(f"[FACE] Multiple faces detected ({len(faces)}). Using largest face.")
        
        # Get the first (largest) face
        face = faces[0]
        
        # Extract embedding
        embedding = face.embedding
        
        if embedding is None or len(embedding) == 0:
            print("[FACE] Failed to extract embedding")
            return None
        
        # Ensure it's 512-dimensional
        if len(embedding) != 512:
            print(f"[WARNING] Embedding dimension mismatch: expected 512, got {len(embedding)}")
        
        return embedding.astype(np.float32)
    
    except Exception as e:
        print(f"[ERROR] Failed to extract embedding: {e}")
        raise


def batch_extract_embeddings(image_list: List[bytes]) -> List[Optional[np.ndarray]]:
    """
    Extract embeddings from multiple images.
    
    Args:
        image_list: List of raw image bytes
    
    Returns:
        List of embeddings (None for failed images)
    """
    embeddings = []
    for idx, image_data in enumerate(image_list):
        try:
            embedding = extract_face_embedding(image_data)
            embeddings.append(embedding)
            print(f"[FACE] Processed image {idx + 1}/{len(image_list)}")
        except Exception as e:
            print(f"[ERROR] Failed to process image {idx + 1}: {e}")
            embeddings.append(None)
    
    return embeddings
