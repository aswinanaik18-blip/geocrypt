"""
Face Similarity Service

Handles comparison of face embeddings using cosine similarity.
Provides matching and ranking functionality.
"""

import numpy as np
from typing import Tuple, List, Dict, Optional


# Recommended thresholds for different scenarios
STRICT_THRESHOLD = 0.65   # For high-security scenarios
NORMAL_THRESHOLD = 0.60   # Default for general authentication
RELAXED_THRESHOLD = 0.55  # For development/testing


def cosine_similarity(embedding1: np.ndarray, embedding2: np.ndarray) -> float:
    """
    Calculate cosine similarity between two embeddings.
    
    Formula: similarity = dot(A,B) / (||A|| * ||B||)
    
    Args:
        embedding1: First 512-dimensional embedding
        embedding2: Second 512-dimensional embedding
    
    Returns:
        Similarity score in range [0, 1]
    """
    if embedding1 is None or embedding2 is None:
        return 0.0
    
    # Ensure vectors are 1D float64
    e1 = embedding1.astype(np.float64).flatten()
    e2 = embedding2.astype(np.float64).flatten()
    
    # Check dimensions
    if e1.shape != e2.shape:
        print(f"[ERROR] Embedding dimension mismatch: {e1.shape} vs {e2.shape}")
        return 0.0
    
    # Compute norms
    norm1 = np.linalg.norm(e1)
    norm2 = np.linalg.norm(e2)
    
    if norm1 == 0 or norm2 == 0:
        return 0.0
    
    # Compute cosine similarity
    similarity = np.dot(e1, e2) / (norm1 * norm2)
    
    # Clamp to [0, 1]
    similarity = max(0.0, min(1.0, float(similarity)))
    
    return similarity


def normalize_embedding(embedding: np.ndarray) -> np.ndarray:
    """
    Normalize an embedding vector to unit length.
    
    Args:
        embedding: 512-dimensional embedding
    
    Returns:
        Normalized embedding
    """
    if embedding is None:
        return None
    
    embedding = embedding.astype(np.float64).flatten()
    norm = np.linalg.norm(embedding)
    
    if norm == 0:
        return embedding
    
    return (embedding / norm).astype(np.float32)


def average_embeddings(embeddings: List[np.ndarray]) -> Optional[np.ndarray]:
    """
    Average multiple embeddings (used for multi-image registration).
    
    Args:
        embeddings: List of 512-dimensional embeddings
    
    Returns:
        Averaged and normalized embedding or None
    """
    if not embeddings or len(embeddings) == 0:
        return None
    
    # Filter out None values
    valid_embeddings = [e for e in embeddings if e is not None]
    
    if len(valid_embeddings) == 0:
        return None
    
    # Stack and average
    embeddings_array = np.array(valid_embeddings, dtype=np.float64)
    average = np.mean(embeddings_array, axis=0)
    
    # Normalize
    return normalize_embedding(average)


def find_best_match(
    target_embedding: np.ndarray,
    stored_embeddings: List[Dict],
    threshold: float = NORMAL_THRESHOLD
) -> Optional[Dict]:
    """
    Find the best matching stored embedding for a target embedding.
    
    Args:
        target_embedding: Query embedding
        stored_embeddings: List of dicts with 'user_id', 'embedding'
        threshold: Similarity threshold for match
    
    Returns:
        Best match dict: {'user_id', 'similarity'} or None
    """
    if not stored_embeddings:
        return None
    
    best_match = None
    best_similarity = 0.0
    
    for entry in stored_embeddings:
        stored_embedding = entry.get('embedding')
        
        if stored_embedding is None:
            continue
        
        similarity = cosine_similarity(target_embedding, stored_embedding)
        
        if similarity > best_similarity:
            best_similarity = similarity
            best_match = {
                'user_id': entry.get('user_id'),
                'similarity': similarity
            }
    
    # Only return match if above threshold
    if best_match and best_similarity >= threshold:
        return best_match
    
    return None


def rank_matches(
    target_embedding: np.ndarray,
    stored_embeddings: List[Dict],
    top_k: int = 5
) -> List[Dict]:
    """
    Rank all stored embeddings by similarity to target.
    
    Args:
        target_embedding: Query embedding
        stored_embeddings: List of dicts with 'user_id', 'embedding'
        top_k: Number of top matches to return
    
    Returns:
        Sorted list of matches: [{'user_id', 'similarity'}, ...]
    """
    matches = []
    
    for entry in stored_embeddings:
        stored_embedding = entry.get('embedding')
        
        if stored_embedding is None:
            continue
        
        similarity = cosine_similarity(target_embedding, stored_embedding)
        
        matches.append({
            'user_id': entry.get('user_id'),
            'similarity': similarity
        })
    
    # Sort by similarity descending
    matches.sort(key=lambda x: x['similarity'], reverse=True)
    
    return matches[:top_k]


def check_for_duplicates(
    new_embedding: np.ndarray,
    stored_embeddings: List[Dict],
    duplicate_threshold: float = 0.75
) -> Optional[str]:
    """
    Check if a new embedding already exists in database
    (prevents duplicate face registrations).
    
    Args:
        new_embedding: New embedding to register
        stored_embeddings: List of existing embeddings
        duplicate_threshold: Threshold for considering as duplicate
    
    Returns:
        user_id if duplicate found, None otherwise
    """
    for entry in stored_embeddings:
        stored_embedding = entry.get('embedding')
        
        if stored_embedding is None:
            continue
        
        similarity = cosine_similarity(new_embedding, stored_embedding)
        
        if similarity >= duplicate_threshold:
            print(f"[SECURITY] Duplicate face detected (similarity: {similarity:.3f})")
            return entry.get('user_id')
    
    return None
