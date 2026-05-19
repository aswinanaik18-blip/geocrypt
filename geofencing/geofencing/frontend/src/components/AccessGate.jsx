/**
 * AccessGate Component — Triple-Gate File Access Control UI
 * 
 * State Machine: IDLE → COLLECTING → VERIFYING → RESULT
 * 
 * Features:
 * - GPS location collection with spinner
 * - WiFi SSID detection (native app or browser)
 * - 3-gate verification (location, time, WiFi)
 * - Detailed gate result display with denial reasons
 * - WFH override indication
 * - Stream token issuance (2-min validity)
 */

import React, { useState, useRef } from 'react';
import { collectDeviceContext, updateContextFileId } from '../utils/deviceContext';
import api from '../services/api';

const AccessGate = ({ fileId, fileName, onAccessGranted, onAccessDenied }) => {
  const [state, setState] = useState('IDLE'); // IDLE, COLLECTING, VERIFYING, RESULT
  const [gateResults, setGateResults] = useState(null);
  const [error, setError] = useState(null);
  const [loadingMessage, setLoadingMessage] = useState('');
  const resultRef = useRef(null);

  const handleVerifyClick = async () => {
    setState('COLLECTING');
    setError(null);

    try {
      // ────────────────────────────────────────────────────────────────
      // STEP 1: Collect device context (GPS, WiFi, timestamp)
      // ────────────────────────────────────────────────────────────────
      setLoadingMessage('📍 Acquiring GPS location...');
      const context = await collectDeviceContext();
      const contextWithFile = updateContextFileId(context, fileId);

      // ────────────────────────────────────────────────────────────────
      // STEP 2: Verify access via triple-gate endpoint
      // ────────────────────────────────────────────────────────────────
      setState('VERIFYING');
      setLoadingMessage('🔐 Checking 3 security conditions...');

      const response = await api.post('/api/access/verify', {
        file_id: fileId,
        current_location: contextWithFile.current_location,
        wifi_ssid: contextWithFile.wifi_ssid,
        client_timestamp: contextWithFile.client_timestamp,
        device_fingerprint: contextWithFile.device_fingerprint,
      });

      // ────────────────────────────────────────────────────────────────
      // STEP 3: Handle result
      // ────────────────────────────────────────────────────────────────
      setState('RESULT');
      setGateResults(response.data);

      if (response.data.access_granted) {
        console.log('✅ Access granted!');
        // Callback with stream token
        if (onAccessGranted) {
          onAccessGranted({
            streamToken: response.data.stream_token,
            gateResults: response.data.gates,
          });
        }
      } else {
        console.log('❌ Access denied');
        if (onAccessDenied) {
          onAccessDenied({
            reasons: response.data.denial_reasons,
            gateResults: response.data.gates,
          });
        }
      }
    } catch (err) {
      console.error('❌ Access verification error:', err);
      setState('RESULT');
      setError(err.message || 'Failed to verify access');
      if (onAccessDenied) {
        onAccessDenied({
          reasons: [err.message || 'Verification failed'],
          gateResults: null,
        });
      }
    }
  };

  const handleReset = () => {
    setState('IDLE');
    setGateResults(null);
    setError(null);
    setLoadingMessage('');
  };

  // ═════════════════════════════════════════════════════════════════════════
  // RENDER: IDLE STATE
  // ═════════════════════════════════════════════════════════════════════════
  if (state === 'IDLE') {
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
        }}
      >
        <div
          style={{
            backgroundColor: '#070b14',
            borderRadius: '12px',
            padding: '48px',
            textAlign: 'center',
            maxWidth: '500px',
            border: '1px solid rgba(255,255,255,0.1)',
            boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
          }}
        >
          {/* Shield Icon */}
          <div
            style={{
              fontSize: '64px',
              marginBottom: '24px',
              animation: 'pulse 2s infinite',
            }}
          >
            🛡️
          </div>

          {/* Title */}
          <h2 style={{ color: '#fff', marginBottom: '16px', marginTop: 0 }}>
            Verify Location to Access File
          </h2>

          {/* File Name */}
          <p style={{ color: '#9ca3af', marginBottom: '32px' }}>
            File: <span style={{ color: '#60a5fa', fontWeight: 'bold' }}>{fileName}</span>
          </p>

          {/* Description */}
          <p style={{ color: '#d1d5db', marginBottom: '32px', lineHeight: '1.6' }}>
            This file is protected by GeoCrypt's security. Your location, current time, and network will be verified.
          </p>

          {/* Button */}
          <button
            onClick={handleVerifyClick}
            style={{
              backgroundColor: '#3b82f6',
              color: '#fff',
              border: 'none',
              padding: '12px 32px',
              borderRadius: '8px',
              fontSize: '16px',
              fontWeight: 'bold',
              cursor: 'pointer',
              transition: 'all 0.3s',
            }}
            onMouseOver={(e) => {
              e.target.style.backgroundColor = '#2563eb';
              e.target.style.transform = 'scale(1.05)';
            }}
            onMouseOut={(e) => {
              e.target.style.backgroundColor = '#3b82f6';
              e.target.style.transform = 'scale(1)';
            }}
          >
            VERIFY LOCATION &amp; OPEN FILE
          </button>

          {/* Security Note */}
          <p style={{ color: '#6b7280', marginTop: '24px', fontSize: '12px' }}>
            ✓ Your data is encrypted and never stored
          </p>
        </div>

        <style>{`
          @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.7; }
          }
        `}</style>
      </div>
    );
  }

  // ═════════════════════════════════════════════════════════════════════════
  // RENDER: COLLECTING / VERIFYING STATE
  // ═════════════════════════════════════════════════════════════════════════
  if (state === 'COLLECTING' || state === 'VERIFYING') {
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
        }}
      >
        <div
          style={{
            backgroundColor: '#070b14',
            borderRadius: '12px',
            padding: '48px',
            textAlign: 'center',
            maxWidth: '500px',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          {/* Spinner */}
          <div
            style={{
              width: '48px',
              height: '48px',
              border: '4px solid rgba(255,255,255,0.2)',
              borderTop: '4px solid #3b82f6',
              borderRadius: '50%',
              margin: '0 auto 24px',
              animation: 'spin 1s linear infinite',
            }}
          />

          {/* Loading Message */}
          <p style={{ color: '#e5e7eb', fontSize: '18px', marginBottom: '8px' }}>
            {loadingMessage}
          </p>

          <p style={{ color: '#9ca3af', fontSize: '14px' }}>
            {state === 'COLLECTING'
              ? 'Requesting permission to access your location...'
              : 'Verifying with server...'}
          </p>

          <style>{`
            @keyframes spin {
              to { transform: rotate(360deg); }
            }
          `}</style>
        </div>
      </div>
    );
  }

  // ═════════════════════════════════════════════════════════════════════════
  // RENDER: RESULT STATE — ACCESS GRANTED
  // ═════════════════════════════════════════════════════════════════════════
  if (state === 'RESULT' && gateResults && !error) {
    const accessGranted = !Object.values(gateResults).some((gate) =>
      gate.passed === false && !gate.note?.includes('WFH')
    );

    if (accessGranted) {
      return (
        <div
          ref={resultRef}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
          }}
        >
          <div
            style={{
              backgroundColor: '#070b14',
              borderRadius: '12px',
              padding: '48px',
              textAlign: 'center',
              maxWidth: '500px',
              border: '2px solid #10b981',
              boxShadow: '0 0 30px rgba(16, 185, 129, 0.2)',
            }}
          >
            {/* Success Icon */}
            <div style={{ fontSize: '64px', marginBottom: '16px' }}>✅</div>

            {/* Title */}
            <h2 style={{ color: '#10b981', marginBottom: '16px', marginTop: 0 }}>
              ACCESS GRANTED
            </h2>

            {/* WFH Notice */}
            {gateResults.location?.note?.includes('WFH') && (
              <p style={{ color: '#fbbf24', marginBottom: '16px', fontSize: '14px' }}>
                ⚠️ WFH override active — all conditions bypassed
              </p>
            )}

            {/* Gate Results Summary */}
            <div
              style={{
                backgroundColor: 'rgba(255,255,255,0.05)',
                borderRadius: '8px',
                padding: '16px',
                marginBottom: '24px',
                textAlign: 'left',
              }}
            >
              {Object.entries(gateResults).map(([gateName, gate]) => (
                <div
                  key={gateName}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '8px 0',
                    borderBottom: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <span style={{ color: '#10b981', marginRight: '8px', fontSize: '18px' }}>
                    ✓
                  </span>
                  <span style={{ color: '#d1d5db', textTransform: 'capitalize' }}>
                    {gateName}
                  </span>
                  {gate.passed && (
                    <span style={{ color: '#9ca3af', fontSize: '12px', marginLeft: 'auto' }}>
                      {gate.distance_m && `${gate.distance_m}m away`}
                      {gate.current_time && `${gate.current_time}`}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Close Button */}
            <button
              onClick={handleReset}
              style={{
                backgroundColor: 'transparent',
                color: '#9ca3af',
                border: '1px solid #4b5563',
                padding: '10px 24px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '14px',
              }}
            >
              Close
            </button>
          </div>
        </div>
      );
    }

    // ═════════════════════════════════════════════════════════════════════
    // RENDER: RESULT STATE — ACCESS DENIED
    // ═════════════════════════════════════════════════════════════════════
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
        }}
      >
        <div
          style={{
            backgroundColor: '#070b14',
            borderRadius: '12px',
            padding: '48px',
            textAlign: 'center',
            maxWidth: '500px',
            border: '2px solid #ef4444',
            boxShadow: '0 0 30px rgba(239, 68, 68, 0.2)',
          }}
        >
          {/* Denied Icon */}
          <div style={{ fontSize: '64px', marginBottom: '16px' }}>❌</div>

          {/* Title */}
          <h2 style={{ color: '#ef4444', marginBottom: '16px', marginTop: 0 }}>
            ACCESS DENIED
          </h2>

          {/* Denial Reasons */}
          <div
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              borderRadius: '8px',
              padding: '16px',
              marginBottom: '24px',
              textAlign: 'left',
            }}
          >
            <p style={{ color: '#fca5a5', fontWeight: 'bold', marginTop: 0, marginBottom: '8px' }}>
              {Object.values(gateResults).filter((g) => !g.passed).length} of 3 conditions not met:
            </p>
            {Object.entries(gateResults).map(([gateName, gate]) => (
              !gate.passed && (
                <div key={gateName} style={{ marginBottom: '8px' }}>
                  <p
                    style={{
                      color: '#fecaca',
                      margin: '0',
                      fontSize: '14px',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <span style={{ marginRight: '8px' }}>✗</span>
                    <span style={{ textTransform: 'capitalize' }}>{gateName}</span>
                  </p>
                  {gate.distance_m !== undefined && (
                    <p style={{ color: '#9ca3af', margin: '0', fontSize: '12px', paddingLeft: '24px' }}>
                      {gate.distance_m}m away (max {gate.allowed_radius_m}m)
                    </p>
                  )}
                  {gate.current_time && (
                    <p style={{ color: '#9ca3af', margin: '0', fontSize: '12px', paddingLeft: '24px' }}>
                      Current time: {gate.current_time} ({gate.current_day})
                    </p>
                  )}
                </div>
              )
            ))}
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
            <button
              onClick={handleReset}
              style={{
                backgroundColor: '#3b82f6',
                color: '#fff',
                border: 'none',
                padding: '10px 24px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '14px',
                fontWeight: 'bold',
              }}
              onMouseOver={(e) => (e.target.style.backgroundColor = '#2563eb')}
              onMouseOut={(e) => (e.target.style.backgroundColor = '#3b82f6')}
            >
              Try Again
            </button>
            <button
              onClick={() => {
                if (onAccessDenied) {
                  onAccessDenied({ reasons: ['User requested help'] });
                }
              }}
              style={{
                backgroundColor: 'transparent',
                color: '#9ca3af',
                border: '1px solid #4b5563',
                padding: '10px 24px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontSize: '14px',
              }}
            >
              Request WFH Access
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ═════════════════════════════════════════════════════════════════════════
  // RENDER: ERROR STATE
  // ═════════════════════════════════════════════════════════════════════════
  if (error) {
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.7)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
        }}
      >
        <div
          style={{
            backgroundColor: '#070b14',
            borderRadius: '12px',
            padding: '48px',
            textAlign: 'center',
            maxWidth: '500px',
            border: '2px solid #f97316',
          }}
        >
          <div style={{ fontSize: '64px', marginBottom: '16px' }}>⚠️</div>

          <h2 style={{ color: '#f97316', marginBottom: '16px', marginTop: 0 }}>
            VERIFICATION ERROR
          </h2>

          <p style={{ color: '#d1d5db', marginBottom: '24px' }}>{error}</p>

          <button
            onClick={handleReset}
            style={{
              backgroundColor: '#3b82f6',
              color: '#fff',
              border: 'none',
              padding: '10px 24px',
              borderRadius: '6px',
              cursor: 'pointer',
              fontSize: '14px',
              fontWeight: 'bold',
            }}
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }
};

export default AccessGate;
