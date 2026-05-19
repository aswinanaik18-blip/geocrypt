import React, { useState, useEffect } from 'react';
import './LocationVerifier.css';

/**
 * LocationVerifier Component
 * 
 * Verifies user's current location matches file's geofence
 * before granting access to the file.
 * 
 * Props:
 * - fileId: File ID to verify location for
 * - geofence: { latitude, longitude, radius_km }
 * - onVerified: Callback when location is verified
 * - onDenied: Callback when location verification fails
 */

const LocationVerifier = ({ fileId, geofence, onVerified, onDenied }) => {
  const [loading, setLoading] = useState(true);
  const [userLocation, setUserLocation] = useState(null);
  const [distance, setDistance] = useState(null);
  const [error, setError] = useState(null);
  const [verificationAttempts, setVerificationAttempts] = useState(0);

  useEffect(() => {
    verifyLocation();
  }, []);

  const haversineDistance = (lat1, lon1, lat2, lon2) => {
    const R = 6371; // Earth's radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  const verifyLocation = async () => {
    setLoading(true);
    setVerificationAttempts(prev => prev + 1);

    try {
      // Get current location
      const position = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
        });
      });

      const { latitude, longitude, accuracy } = position.coords;
      setUserLocation({ latitude, longitude, accuracy });

      // Calculate distance
      const dist = haversineDistance(
        latitude,
        longitude,
        geofence.latitude,
        geofence.longitude
      );
      setDistance(dist);

      // Check if within geofence
      if (dist <= geofence.radius_km) {
        // Send verification request to backend
        const response = await fetch(`/api/geo/verify-location?file_id=${fileId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            latitude,
            longitude,
            accuracy,
          }),
          credentials: 'include',
        });

        if (response.ok) {
          setLoading(false);
          onVerified();
        } else {
          const data = await response.json();
          setError(data.detail || 'Verification failed');
          onDenied(data.detail);
          setLoading(false);
        }
      } else {
        setError(`Location is ${dist.toFixed(2)} km away from allowed area (max: ${geofence.radius_km} km)`);
        onDenied(error);
        setLoading(false);
      }
    } catch (err) {
      const errorMsg = err.code === 1 
        ? 'Location access denied. Please enable location services.'
        : err.message || 'Failed to verify location';
      setError(errorMsg);
      onDenied(errorMsg);
      setLoading(false);
    }
  };

  const handleRetry = () => {
    setError(null);
    verifyLocation();
  };

  return (
    <div className="location-verifier">
      <div className="location-verifier-card">
        <div className="location-verifier-header">
          <h3>📍 Location Verification</h3>
          <p>This file requires location verification to access</p>
        </div>

        {loading && (
          <div className="location-verifier-loading">
            <div className="spinner"></div>
            <p>Verifying your location...</p>
            {verificationAttempts > 1 && (
              <p className="attempt-count">Attempt {verificationAttempts}</p>
            )}
          </div>
        )}

        {error && !loading && (
          <div className="location-verifier-error">
            <div className="error-icon">⚠️</div>
            <h4>Verification Failed</h4>
            <p>{error}</p>

            {userLocation && distance !== null && (
              <div className="location-details">
                <p><strong>Your location:</strong> {userLocation.latitude.toFixed(4)}, {userLocation.longitude.toFixed(4)}</p>
                <p><strong>Accuracy:</strong> ±{(userLocation.accuracy || 0).toFixed(0)} meters</p>
                <p><strong>Allowed area:</strong> {geofence.latitude.toFixed(4)}, {geofence.longitude.toFixed(4)}</p>
                <p><strong>Current distance:</strong> {distance.toFixed(2)} km</p>
                <p><strong>Allowed radius:</strong> {geofence.radius_km} km</p>
              </div>
            )}

            <div className="location-verifier-actions">
              <button onClick={handleRetry} className="btn-retry">
                🔄 Retry Verification
              </button>
            </div>
          </div>
        )}

        {!loading && !error && (
          <div className="location-verifier-success">
            <div className="success-icon">✓</div>
            <h4>Location Verified</h4>
            <p>You are within the allowed area for this file.</p>
            {userLocation && distance !== null && (
              <p className="distance-info">
                Distance from center: {distance.toFixed(2)} km (max: {geofence.radius_km} km)
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default LocationVerifier;
