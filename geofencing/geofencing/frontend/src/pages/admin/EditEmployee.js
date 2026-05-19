import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { User, ArrowLeft, MapPin, Wifi, Clock, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { adminAPI } from '../../services/api';

export default function EditEmployee() {
  const { employeeId } = useParams();
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    allocated_location: { lat: '', lng: '' },
    allocated_wifi_ssid: '',
    allocated_time_start: '',
    allocated_time_end: ''
  });
  const [loading, setLoading] = useState(false);
  const [fetchLoading, setFetchLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    fetchEmployee();
  }, [employeeId]);

  const fetchEmployee = async () => {
    try {
      const response = await adminAPI.getEmployee(employeeId);
      const emp = response.data;

      // Read from allocated_access (nested) with fallback to flat legacy fields
      const aa     = emp.allocated_access || {};
      const loc    = aa.allocated_location || emp.allocated_location || {};
      const wins   = aa.allocated_time_windows || [];
      const ssids  = aa.allocated_wifi_ssids   || [];

      // First time window → populate the two time fields
      const firstWin = wins[0] || {};

      setFormData({
        name:                emp.name  || '',
        phone:               emp.phone || '',
        allocated_location: {
          lat: loc.latitude  ?? loc.lat ?? '',
          lng: loc.longitude ?? loc.lng ?? '',
          radius_meters: loc.radius_meters ?? 500,
        },
        // Show existing SSIDs as comma-separated string for easy editing
        allocated_wifi_ssid: ssids.join(', ') || emp.allocated_wifi_ssid || '',
        allocated_time_start: firstWin.start_time || emp.allocated_time_start || '',
        allocated_time_end:   firstWin.end_time   || emp.allocated_time_end   || '',
      });
    } catch (error) {
      toast.error('Failed to load employee data');
      navigate('/admin/employees');
    } finally {
      setFetchLoading(false);
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    if (name.includes('.')) {
      const [parent, child] = name.split('.');
      setFormData(prev => ({
        ...prev,
        [parent]: {
          ...prev[parent],
          [child]: value
        }
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        [name]: value
      }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      const lat = parseFloat(formData.allocated_location.lat);
      const lng = parseFloat(formData.allocated_location.lng);
      const radius = parseFloat(formData.allocated_location.radius_meters) || 500;

      // Parse SSIDs: comma-separated string → array of trimmed strings
      const ssidList = formData.allocated_wifi_ssid
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      // Build the nested allocated_access object that the gate checks use
      // FIX: lat && lng is falsy when either value is 0 (valid coord!).
      // A coordinate like lat=0 (equator) or lng=0 (prime meridian) would
      // silently drop the location, leaving stale/wrong values in MongoDB.
      const hasValidCoords =
        !isNaN(lat) && isFinite(lat) &&
        !isNaN(lng) && isFinite(lng) &&
        String(formData.allocated_location.lat).trim()  !== '' &&
        String(formData.allocated_location.lng).trim()  !== '';

      if (!hasValidCoords) {
        toast.error('Please enter valid latitude and longitude values');
        setLoading(false);
        return;
      }

      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        toast.error('Latitude must be –90 to 90 and Longitude –180 to 180. Check you have not swapped them.');
        setLoading(false);
        return;
      }

      const allocated_access = {
        allocated_location: {
          latitude:      lat,
          longitude:     lng,
          radius_meters: radius,
        },
        allocated_wifi_ssids: ssidList,
        allocated_time_windows: formData.allocated_time_start && formData.allocated_time_end
          ? [{
              days:       ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],
              start_time: formData.allocated_time_start,
              end_time:   formData.allocated_time_end,
            }]
          : [],
      };

      const submitData = {
        name:             formData.name,
        phone:            formData.phone,
        allocated_access, // single nested field — backend does $set on this
      };

      await adminAPI.editEmployee(employeeId, submitData);
      toast.success('Employee updated successfully!');
      navigate('/admin/employees');
    } catch (error) {
      const detail = error.response?.data?.detail;
      const message =
        typeof detail === 'string'
          ? detail
          : Array.isArray(detail)
          ? detail.map((d) => d.msg).join(', ')
          : 'Failed to update employee';
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };


  if (fetchLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <button
            onClick={() => navigate('/admin/employees')}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-3xl font-bold text-gray-900">Edit Employee</h1>
            <p className="text-gray-600 mt-1">Update employee information and access restrictions</p>
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="bg-white rounded-xl shadow-lg border border-gray-100 p-8">
        <form onSubmit={handleSubmit} className="space-y-8">
          {/* Basic Information */}
          <div>
            <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
              <User className="w-5 h-5 mr-2 text-blue-600" />
              Basic Information
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Full Name
                </label>
                <input
                  type="text"
                  name="name"
                  required
                  value={formData.name}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
                  placeholder="Enter full name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Phone Number
                </label>
                <input
                  type="tel"
                  name="phone"
                  required
                  value={formData.phone}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-colors"
                  placeholder="Enter phone number"
                />
              </div>
            </div>
          </div>

          {/* Location Restrictions */}
          <div>
            <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
              <MapPin className="w-5 h-5 mr-2 text-green-600" />
              Location Restrictions
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Latitude
                </label>
                <input
                  type="number"
                  step="any"
                  name="allocated_location.lat"
                  value={formData.allocated_location.lat}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-transparent transition-colors"
                  placeholder="e.g., 12.9716"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Longitude
                </label>
                <input
                  type="number"
                  step="any"
                  name="allocated_location.lng"
                  value={formData.allocated_location.lng}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-transparent transition-colors"
                  placeholder="e.g., 77.5946"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Allowed Radius (metres)
                </label>
                <input
                  type="number"
                  name="allocated_location.radius_meters"
                  value={formData.allocated_location.radius_meters || 500}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-transparent transition-colors"
                  placeholder="500"
                  min="50"
                />
              </div>
            </div>
          </div>

          {/* Network Restrictions */}
          <div>
            <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
              <Wifi className="w-5 h-5 mr-2 text-purple-600" />
              Network Restrictions
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-1 gap-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  WiFi SSID
                </label>
                <input
                  type="text"
                  name="allocated_wifi_ssid"
                  value={formData.allocated_wifi_ssid}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent transition-colors"
                  placeholder="e.g. moto  or  moto, HomeWifi, OfficeNet"
                />
              </div>
            </div>
          </div>

          {/* Time Restrictions */}
          <div>
            <h3 className="text-xl font-semibold text-gray-900 mb-6 flex items-center">
              <Clock className="w-5 h-5 mr-2 text-orange-600" />
              Time Restrictions
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Start Time (HH:MM)
                </label>
                <input
                  type="time"
                  name="allocated_time_start"
                  value={formData.allocated_time_start}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-colors"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  End Time (HH:MM)
                </label>
                <input
                  type="time"
                  name="allocated_time_end"
                  value={formData.allocated_time_end}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <div className="flex justify-end space-x-4 pt-6 border-t border-gray-200">
            <button
              type="button"
              onClick={() => navigate('/admin/employees')}
              className="px-6 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin mr-2"></div>
              ) : (
                <Save className="w-5 h-5 mr-2" />
              )}
              {loading ? 'Updating...' : 'Update Employee'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}