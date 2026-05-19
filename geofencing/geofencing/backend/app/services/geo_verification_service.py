"""
Geo-fencing verification service.

Provides geo-location verification for file access using Haversine formula.
All distances are in METERS for consistency.
"""

import math
from typing import Tuple, Dict, Optional


def haversine_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """
    Calculate distance between two points on Earth using Haversine formula.
    
    Args:
        lat1, lon1: User's current location
        lat2, lon2: Allowed location
    
    Returns:
        Distance in METERS
    """
    R = 6371000  # Earth's radius in meters
    
    lat1_rad = math.radians(lat1)
    lat2_rad = math.radians(lat2)
    delta_lat = math.radians(lat2 - lat1)
    delta_lon = math.radians(lon2 - lon1)
    
    a = math.sin(delta_lat / 2) ** 2 + math.cos(lat1_rad) * math.cos(lat2_rad) * math.sin(delta_lon / 2) ** 2
    c = 2 * math.asin(math.sqrt(a))
    distance = R * c
    
    return distance


def verify_location(
    user_lat: float,
    user_lon: float,
    allowed_lat: float,
    allowed_lon: float,
    radius_meters: float = 500.0,
) -> Tuple[bool, str, float]:
    """
    Verify if user's location is within geofence radius.
    
    Args:
        user_lat, user_lon: User's current location
        allowed_lat, allowed_lon: Allowed center location
        radius_meters: Allowed radius in METERS (default: 500m)
    
    Returns:
        Tuple of (is_within_geofence, message, distance_meters)
    """
    try:
        distance = haversine_distance(user_lat, user_lon, allowed_lat, allowed_lon)
        
        if distance <= radius_meters:
            return True, f"Location verified ({distance:.2f}m from allowed area)", distance
        else:
            return False, f"Location outside geofence ({distance:.2f}m > {radius_meters}m)", distance
    except Exception as e:
        return False, f"Location verification failed: {str(e)}", 0.0


def calculate_geofence_radius(
    file_importance: str = "normal",
) -> float:
    """
    Returns the geofence radius in metres.

    All file classifications use the same 500 m hard limit so that the
    admin-approved location is always strictly enforced regardless of how
    a file is classified.  The file_importance parameter is retained for
    backward compatibility but no longer affects the returned value.
    """
    return 500.0


def get_location_context(
    latitude: float,
    longitude: float,
) -> Dict[str, any]:
    """
    Get context information about a location.
    (In production, integrate with reverse geocoding API)
    
    Returns location details like city, country, etc.
    """
    return {
        "latitude": latitude,
        "longitude": longitude,
        "accuracy": "approximate",
        "timestamp": None,  # Should be from GPS
    }