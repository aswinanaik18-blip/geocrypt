/**
 * AdminAccessPolicy Component
 * 
 * Configure per-employee triple-gate access policies:
 * - Location picker with geofence radius
 * - Multiple time windows (work days + hours + timezone)
 * - WiFi SSID whitelist
 * - WFH period approval management
 */

import React, { useState, useEffect } from 'react';
import { apiCall } from '../services/api';

const AdminAccessPolicy = ({ userId, employeeEmail, onSave, onCancel }) => {
  const TIMEZONE_LIST = [
    'UTC',
    'Asia/Kolkata',
    'Asia/Shanghai',
    'Asia/Tokyo',
    'Europe/London',
    'Europe/Paris',
    'America/New_York',
    'America/Los_Angeles',
    'America/Chicago',
  ];

  const DAYS_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // ─────────────────────────────────────────────────────────────────────
  // STATE
  // ─────────────────────────────────────────────────────────────────────
  const [formData, setFormData] = useState({
    location_name: 'HQ',
    allocated_location: {
      latitude: 37.7749, // Default: San Francisco
      longitude: -122.4194,
      radius_meters: 500,
    },
    allocated_time_windows: [
      {
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        start_time: '09:00',
        end_time: '18:00',
        timezone: 'UTC',
      },
    ],
    allocated_wifi_ssids: [],
    wfh_periods: [],
  });

  const [newWifiSSID, setNewWifiSSID] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  // Load existing policy on mount
  useEffect(() => {
    const loadPolicy = async () => {
      try {
        const response = await apiCall('GET', `/api/admin/users/${userId}/access-policy`);
        if (response.data) {
          setFormData(response.data);
        }
      } catch (err) {
        console.error('Failed to load access policy:', err);
      }
    };
    loadPolicy();
  }, [userId]);

  // ─────────────────────────────────────────────────────────────────────
  // HANDLERS
  // ─────────────────────────────────────────────────────────────────────

  const handleLocationChange = (field, value) => {
    setFormData({
      ...formData,
      allocated_location: {
        ...formData.allocated_location,
        [field]: field === 'radius_meters' ? parseInt(value) : parseFloat(value),
      },
    });
  };

  const handleLocationName = (value) => {
    setFormData({
      ...formData,
      location_name: value,
    });
  };

  const handleTimeWindowChange = (index, field, value) => {
    const updated = [...formData.allocated_time_windows];
    if (field === 'days') {
      updated[index].days = value;
    } else {
      updated[index][field] = value;
    }
    setFormData({ ...formData, allocated_time_windows: updated });
  };

  const handleAddWifiSSID = () => {
    if (newWifiSSID.trim() && !formData.allocated_wifi_ssids.includes(newWifiSSID)) {
      setFormData({
        ...formData,
        allocated_wifi_ssids: [...formData.allocated_wifi_ssids, newWifiSSID],
      });
      setNewWifiSSID('');
    }
  };

  const handleRemoveWifiSSID = (index) => {
    setFormData({
      ...formData,
      allocated_wifi_ssids: formData.allocated_wifi_ssids.filter((_, i) => i !== index),
    });
  };

  const handleAddTimeWindow = () => {
    setFormData({
      ...formData,
      allocated_time_windows: [
        ...formData.allocated_time_windows,
        {
          days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          start_time: '09:00',
          end_time: '18:00',
          timezone: 'UTC',
        },
      ],
    });
  };

  const handleRemoveTimeWindow = (index) => {
    setFormData({
      ...formData,
      allocated_time_windows: formData.allocated_time_windows.filter((_, i) => i !== index),
    });
  };

  const handleSave = async () => {
    setLoading(true);
    setMessage('');
    try {
      await apiCall('PUT', `/api/admin/users/${userId}/access-policy`, {
        allocated_access: {
          location_name: formData.location_name,
          allocated_location: formData.allocated_location,
          allocated_time_windows: formData.allocated_time_windows,
          allocated_wifi_ssids: formData.allocated_wifi_ssids,
          wfh_periods: formData.wfh_periods,
        },
      });
      setMessage('✓ Access policy saved successfully');
      if (onSave) onSave();
    } catch (err) {
      setMessage(`✗ Error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────

  const inputStyle = {
    width: '100%',
    padding: '10px',
    backgroundColor: '#1f2937',
    border: '1px solid #4b5563',
    borderRadius: '6px',
    color: '#e5e7eb',
    fontFamily: 'inherit',
    fontSize: '14px',
    boxSizing: 'border-box',
    marginBottom: '8px',
  };

  const labelStyle = {
    color: '#9ca3af',
    fontSize: '13px',
    fontWeight: 'bold',
    marginBottom: '6px',
    display: 'block',
  };

  const sectionStyle = {
    backgroundColor: '#1f2937',
    borderRadius: '8px',
    padding: '20px',
    marginBottom: '20px',
    border: '1px solid #374151',
  };

  const sectionTitleStyle = {
    color: '#60a5fa',
    fontSize: '16px',
    fontWeight: 'bold',
    marginBottom: '16px',
    marginTop: 0,
  };

  return (
    <div
      style={{
        maxWidth: '900px',
        margin: '0 auto',
        padding: '24px',
        backgroundColor: '#0f172a',
        borderRadius: '12px',
        border: '1px solid #1e293b',
      }}
    >
      {/* HEADER */}
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ color: '#fff', marginTop: 0, marginBottom: '8px' }}>
          Access Policy Configuration
        </h2>
        <p style={{ color: '#9ca3af', margin: 0 }}>
          Employee: <span style={{ color: '#60a5fa', fontWeight: 'bold' }}>{employeeEmail}</span>
        </p>
      </div>

      {/* MESSAGE */}
      {message && (
        <div
          style={{
            padding: '12px',
            marginBottom: '20px',
            borderRadius: '6px',
            backgroundColor: message.includes('✗') ? '#7f1d1d' : '#0f5f0f',
            color: message.includes('✗') ? '#fca5a5' : '#86efac',
            fontSize: '14px',
          }}
        >
          {message}
        </div>
      )}

      {/* ─────────────────────── GATE 1: LOCATION ────────────────────────── */}
      <div style={sectionStyle}>
        <p style={sectionTitleStyle}>🗺️ GATE 1: Office Location</p>

        <div>
          <label style={labelStyle}>Location Name</label>
          <input
            type="text"
            value={formData.location_name}
            onChange={(e) => handleLocationName(e.target.value)}
            style={inputStyle}
            placeholder="e.g., HQ Building A"
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          <div>
            <label style={labelStyle}>Latitude</label>
            <input
              type="number"
              step="0.0001"
              value={formData.allocated_location.latitude}
              onChange={(e) => handleLocationChange('latitude', e.target.value)}
              style={inputStyle}
              placeholder="37.7749"
            />
          </div>
          <div>
            <label style={labelStyle}>Longitude</label>
            <input
              type="number"
              step="0.0001"
              value={formData.allocated_location.longitude}
              onChange={(e) => handleLocationChange('longitude', e.target.value)}
              style={inputStyle}
              placeholder="-122.4194"
            />
          </div>
        </div>

        <div>
          <label style={labelStyle}>
            Access Radius: {formData.allocated_location.radius_meters}m
          </label>
          <input
            type="range"
            min="100"
            max="50000"
            step="100"
            value={formData.allocated_location.radius_meters}
            onChange={(e) => handleLocationChange('radius_meters', e.target.value)}
            style={{ width: '100%' }}
          />
          <p style={{ color: '#6b7280', fontSize: '12px', margin: '8px 0 0 0' }}>
            {formData.allocated_location.radius_meters < 1000
              ? `${formData.allocated_location.radius_meters}m (building)`
              : `${(formData.allocated_location.radius_meters / 1000).toFixed(1)}km (campus)`}
          </p>
        </div>
      </div>

      {/* ─────────────────────── GATE 2: TIME WINDOWS ────────────────────── */}
      <div style={sectionStyle}>
        <p style={sectionTitleStyle}>⏰ GATE 2: Access Hours</p>

        {formData.allocated_time_windows.map((window, idx) => (
          <div
            key={idx}
            style={{
              backgroundColor: '#111827',
              borderRadius: '6px',
              padding: '16px',
              marginBottom: '12px',
              border: '1px solid #374151',
            }}
          >
            {/* Days Selection */}
            <label style={labelStyle}>Days</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '12px' }}>
              {DAYS_FULL.map((fullDay, dayIdx) => (
                <label key={dayIdx} style={{ display: 'flex', alignItems: 'center', color: '#d1d5db', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={window.days.includes(DAYS_SHORT[dayIdx])}
                    onChange={(e) => {
                      const newDays = e.target.checked
                        ? [...window.days, DAYS_SHORT[dayIdx]]
                        : window.days.filter((d) => d !== DAYS_SHORT[dayIdx]);
                      handleTimeWindowChange(idx, 'days', newDays);
                    }}
                    style={{ marginRight: '6px' }}
                  />
                  {DAYS_SHORT[dayIdx]}
                </label>
              ))}
            </div>

            {/* Time Range */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '12px' }}>
              <div>
                <label style={labelStyle}>Start Time</label>
                <input
                  type="time"
                  value={window.start_time}
                  onChange={(e) => handleTimeWindowChange(idx, 'start_time', e.target.value)}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>End Time</label>
                <input
                  type="time"
                  value={window.end_time}
                  onChange={(e) => handleTimeWindowChange(idx, 'end_time', e.target.value)}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Timezone</label>
                <select
                  value={window.timezone}
                  onChange={(e) => handleTimeWindowChange(idx, 'timezone', e.target.value)}
                  style={inputStyle}
                >
                  {TIMEZONE_LIST.map((tz) => (
                    <option key={tz} value={tz} style={{ backgroundColor: '#1f2937', color: '#fff' }}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Remove Button */}
            {formData.allocated_time_windows.length > 1 && (
              <button
                onClick={() => handleRemoveTimeWindow(idx)}
                style={{
                  backgroundColor: '#7f1d1d',
                  color: '#fca5a5',
                  border: 'none',
                  padding: '6px 12px',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '12px',
                }}
              >
                Remove Window
              </button>
            )}
          </div>
        ))}

        <button
          onClick={handleAddTimeWindow}
          style={{
            backgroundColor: 'transparent',
            color: '#60a5fa',
            border: '1px dashed #60a5fa',
            padding: '8px 16px',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: 'bold',
          }}
        >
          + Add Time Window
        </button>
      </div>

      {/* ─────────────────────── GATE 3: WIFI SSIDS ────────────────────── */}
      <div style={sectionStyle}>
        <p style={sectionTitleStyle}>📡 GATE 3: Allowed WiFi Networks</p>

        {/* WiFi Tag List */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            marginBottom: '12px',
          }}
        >
          {formData.allocated_wifi_ssids.map((ssid, idx) => (
            <div
              key={idx}
              style={{
                backgroundColor: '#1e3a8a',
                color: '#60a5fa',
                padding: '6px 12px',
                borderRadius: '20px',
                display: 'flex',
                alignItems: 'center',
                fontSize: '13px',
              }}
            >
              {ssid}
              <button
                onClick={() => handleRemoveWifiSSID(idx)}
                style={{
                  backgroundColor: 'transparent',
                  color: '#60a5fa',
                  border: 'none',
                  marginLeft: '8px',
                  cursor: 'pointer',
                  fontSize: '16px',
                  padding: 0,
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        {/* WiFi Input */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            value={newWifiSSID}
            onChange={(e) => setNewWifiSSID(e.target.value)}
            onKeyPress={(e) => e.key === 'Enter' && handleAddWifiSSID()}
            style={{ ...inputStyle, marginBottom: 0, flex: 1 }}
            placeholder="e.g., OFFICE_5GHz"
          />
          <button
            onClick={handleAddWifiSSID}
            style={{
              backgroundColor: '#3b82f6',
              color: '#fff',
              border: 'none',
              padding: '10px 20px',
              borderRadius: '6px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 'bold',
            }}
          >
            Add
          </button>
        </div>
      </div>

      {/* ─────────────────────── ACTION BUTTONS ─────────────────────────── */}
      <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
        <button
          onClick={onCancel}
          style={{
            backgroundColor: 'transparent',
            color: '#9ca3af',
            border: '1px solid #4b5563',
            padding: '10px 24px',
            borderRadius: '6px',
            cursor: 'pointer',
            fontSize: '14px',
            fontWeight: 'bold',
          }}
        >
          Cancel
        </button>
        <button
          onClick={handleSave}
          disabled={loading}
          style={{
            backgroundColor: '#10b981',
            color: '#fff',
            border: 'none',
            padding: '10px 24px',
            borderRadius: '6px',
            cursor: loading ? 'not-allowed' : 'pointer',
            fontSize: '14px',
            fontWeight: 'bold',
            opacity: loading ? 0.5 : 1,
          }}
        >
          {loading ? 'Saving...' : 'Save Policy'}
        </button>
      </div>
    </div>
  );
};

export default AdminAccessPolicy;
