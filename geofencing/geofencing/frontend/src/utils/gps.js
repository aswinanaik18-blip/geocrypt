/**
 * gps.js
 * -------
 * Single responsibility: ask the browser for the employee's current GPS
 * coordinates and return them in a plain object.
 *
 * Rules enforced here:
 *  - enableHighAccuracy: true  → browser must use hardware GPS, not IP lookup
 *  - timeout: 15 000 ms        → fail fast if the device has no GPS signal
 *  - maximumAge: 0             → NEVER serve a cached position; always a fresh fix
 *
 * The caller (verifyAndAccessFile) must call this on every access attempt so
 * that an employee who has moved out of the geofence is always caught.
 */

/**
 * Returns a promise that resolves to:
 *   { lat: number, lng: number, accuracy: number }
 *
 * accuracy is in metres (1-sigma error circle) as reported by the browser.
 * It is forwarded to the backend only for logging — the backend no longer
 * uses it to skip or relax the geofence check.
 *
 * Rejects with an Error whose message is safe to display to the employee.
 */
export function getCurrentLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Your browser does not support location services. Please use a modern browser.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          lat:      position.coords.latitude,
          lng:      position.coords.longitude,
          accuracy: position.coords.accuracy,   // metres — logged by backend, not used for gate logic
        });
      },
      (err) => {
        // Map browser GeolocationPositionError codes to readable messages
        const messages = {
          1: 'Location permission denied. Please allow location access in your browser settings and try again.',
          2: 'Location unavailable. Ensure you are in an area with GPS signal and try again.',
          3: 'Location request timed out. Move to an open area with better GPS signal and try again.',
        };
        reject(new Error(messages[err.code] || 'Unable to determine your location. Please try again.'));
      },
      {
        enableHighAccuracy: true,   // demand hardware GPS — refuse IP/WiFi fallback
        timeout:            15000,  // 15 s — enough for a cold GPS fix indoors
        maximumAge:         0,      // no cached positions — always a live reading
      }
    );
  });
}