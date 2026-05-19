/**
 * Device Context Collection Utility
 * Collects GPS location, WiFi SSID, timestamp for triple-gate access verification
 * 
 * Features:
 * - GPS geolocation with accuracy info
 * - WiFi SSID detection (Option A: native app bridge, fallback to network type)
 * - Client timestamp in ISO format for server timezone conversion
 * - Device fingerprint for consistency checks
 * - Comprehensive error handling
 */

/**
 * Attempt to get WiFi SSID from native app bridge
 * 
 * For Electron/React Native deployments that expose window.__GEOCRYPT_NATIVE__
 * This is the most secure approach - can't be spoofed by browser.
 */
const getWifiSSIDNative = async () => {
  try {
    if (window.__GEOCRYPT_NATIVE__?.getWifiSSID) {
      const ssid = await window.__GEOCRYPT_NATIVE__.getWifiSSID();
      console.log('✓ WiFi SSID from native bridge:', ssid ? ssid.substring(0, 8) + '...' : 'NONE');
      return ssid || '__NO_WIFI__';
    }
  } catch (error) {
    console.warn('⚠ Native WiFi bridge error:', error.message);
  }
  return null;
};

/**
 * Fallback: Detect network type via navigator.connection API
 * 
 * Does NOT expose SSID directly, but indicates if WiFi/cellular/ethernet.
 * Server validates actual IP range separately.
 */
const getNetworkType = () => {
  try {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!connection) {
      console.warn('⚠ navigator.connection not available (no NetworkType API)');
      return '__UNKNOWN_NETWORK__';
    }

    const type = connection.type || connection.effectiveType;
    console.log('✓ Network type detected:', type);
    
    // Filter out non-WiFi networks early
    if (type === 'cellular' || type === '4g' || type === '5g' || type === '3g') {
      return '__CELLULAR_NETWORK__';
    }

    if (type === 'wifi' || type === 'ethernet') {
      // Cannot confirm actual SSID from browser, server will validate IP
      return '__WIFI_CONNECTED__';
    }

    return type;
  } catch (error) {
    console.warn('⚠ Network type detection failed:', error.message);
    return '__UNKNOWN_NETWORK__';
  }
};

/**
 * Get WiFi SSID with fallback strategy
 * 
 * Priority:
 * 1. Native app bridge (Electron/React Native) - most secure
 * 2. Network type detection (browser API) - best effort fallback
 */
export const getWifiSSID = async () => {
  // Try Option A: Native app bridge first
  const nativeSSID = await getWifiSSIDNative();
  if (nativeSSID) return nativeSSID;

  // Fallback to Option C: Network type detection
  return getNetworkType();
};

/**
 * Get GPS location with accuracy info
 * 
 * Uses navigator.geolocation with high accuracy for campus-level precision
 * Timeout: 8 seconds (compromise between accuracy and UX)
 */
const getGPSLocation = () => {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('GPS timeout - took longer than 8 seconds'));
    }, 8000);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timeout);
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy_meters: position.coords.accuracy,
          altitude: position.coords.altitude,
          altitudeAccuracy: position.coords.altitudeAccuracy,
          timestamp: new Date(position.timestamp).toISOString(),
        });
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      },
      {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 0, // Don't use cached position
      }
    );
  });
};

/**
 * Generate device fingerprint for consistency checks
 * 
 * Combines: User-Agent, screen size, timezone, platform, languages
 * NOT used for authentication, only for request consistency logging
 */
const generateFingerprint = async () => {
  try {
    const fingerprint = {
      userAgent: navigator.userAgent,
      screen: `${window.screen.width}x${window.screen.height}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      language: navigator.language,
      platform: navigator.platform,
      hardwareConcurrency: navigator.hardwareConcurrency || 'unknown',
      deviceMemory: navigator.deviceMemory || 'unknown',
      vendor: navigator.vendor,
    };

    // Create simple checksum
    const str = JSON.stringify(fingerprint);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }

    return `fp_${Math.abs(hash).toString(16)}`;
  } catch (error) {
    console.warn('⚠ Fingerprint generation failed:', error);
    return `fp_${Date.now()}`;
  }
};

/**
 * MAIN EXPORT: Collect all device context for /api/access/verify endpoint
 * 
 * Returns complete context object for triple-gate verification:
 * - location: latitude, longitude, accuracy
 * - wifi_ssid: detected WiFi network identifier
 * - client_timestamp: ISO format (server converts to employee timezone)
 * - device_fingerprint: for consistency checks
 * 
 * Throws: Error with descriptive message if GPS or other critical data unavailable
 */
export const collectDeviceContext = async () => {
  try {
    console.log('📍 Collecting device context for access verification...');

    // 1. Get GPS location (critical - required for gate 1)
    let locationData;
    try {
      locationData = await getGPSLocation();
      console.log('✓ GPS location acquired:', {
        lat: locationData.latitude.toFixed(4),
        lon: locationData.longitude.toFixed(4),
        accuracy: `±${Math.round(locationData.accuracy_meters)}m`,
      });
    } catch (error) {
      console.error('✗ GPS location failed:', error.message);
      throw new Error(
        `GPS required for location verification: ${error.message}`
      );
    }

    // 2. Get WiFi SSID (required for gate 3)
    let wifiSSID;
    try {
      wifiSSID = await getWifiSSID();
      console.log('✓ WiFi SSID acquired:', wifiSSID.substring(0, 3) + '***');
    } catch (error) {
      console.warn('⚠ WiFi detection failed, using fallback:', error.message);
      wifiSSID = '__WIFI_DETECTION_FAILED__';
    }

    // 3. Get client timestamp (required for timezone conversion server-side)
    const clientTimestamp = new Date().toISOString();

    // 4. Generate device fingerprint (optional but recommended)
    const deviceFingerprint = await generateFingerprint();

    const context = {
      file_id: null, // Must be set by caller
      current_location: {
        latitude: locationData.latitude,
        longitude: locationData.longitude,
      },
      wifi_ssid: wifiSSID,
      client_timestamp: clientTimestamp,
      device_fingerprint: deviceFingerprint,
      // Additional info for logging (not sent to server in verify request)
      _debug: {
        gps_accuracy_m: Math.round(locationData.accuracy_meters),
        network_type: navigator.connection?.type || 'unknown',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    };

    console.log('✅ Device context collected successfully');
    return context;
  } catch (error) {
    console.error('❌ Device context collection failed:', error);
    throw error;
  }
};

/**
 * Update existing context with file_id
 * 
 * Usage:
 * const context = await collectDeviceContext();
 * const contextWithFile = updateContextFileId(context, fileId);
 */
export const updateContextFileId = (context, fileId) => {
  return {
    ...context,
    file_id: fileId,
  };
};

/**
 * Check device context collection prerequisites
 * 
 * Returns: { ready: bool, issues: [] }
 * Useful for pre-flight checks before showing access gate
 */
export const checkContextPrerequisites = () => {
  const issues = [];

  if (!navigator.geolocation) {
    issues.push('GPS (geolocation) not available on this browser');
  }

  if (!navigator.connection && !window.__GEOCRYPT_NATIVE__?.getWifiSSID) {
    issues.push('WiFi detection requires navigator.connection API or native app');
  }

  if (!window.isSecureContext && !window.__GEOCRYPT_NATIVE__) {
    issues.push('HTTPS or localhost or native app required for geolocation');
  }

  return {
    ready: issues.length === 0,
    issues,
  };
};
