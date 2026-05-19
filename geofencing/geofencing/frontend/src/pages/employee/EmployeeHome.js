import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  MapPin,
  Wifi,
  Clock,
  Shield,
  AlertCircle,
  CheckCircle,
  XCircle,
  Home,
  TrendingUp,
  Activity,
  Calendar,
  FileText,
  Plus
} from 'lucide-react';
import { employeeAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';

export default function EmployeeHome() {
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
    try {
      const response = await employeeAPI.getDashboard();
      setDashboardData(response.data);
    } catch (error) {
      toast.error('Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  const successfulAccesses = dashboardData?.recent_logs?.filter(log => log.success).length || 0;
  const totalAccesses = dashboardData?.recent_logs?.length || 0;
  const successRate = totalAccesses > 0 ? Math.round((successfulAccesses / totalAccesses) * 100) : 0;

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-600 to-indigo-700 rounded-xl shadow-lg p-8 text-white">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-4xl font-bold">Welcome back, {user?.name}!</h1>
            <p className="text-blue-100 mt-2 text-lg">Manage your workspace and access settings</p>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center space-x-3 bg-white bg-opacity-20 rounded-lg px-4 py-2">
              <Shield className="w-6 h-6" />
              <span className="text-sm font-medium">Secure Connection</span>
            </div>
            <div className="flex gap-2">
              <Link
                to="/employee/files"
                className="flex items-center justify-center space-x-2 bg-white text-blue-600 hover:bg-gray-100 rounded-lg px-4 py-2 font-medium transition-colors"
              >
                <FileText className="w-5 h-5" />
                <span>Access Files</span>
              </Link>
              <button
                onClick={() => navigate('/employee/wfh-request')}
                className="flex items-center justify-center space-x-2 bg-green-500 hover:bg-green-600 text-white rounded-lg px-4 py-2 font-medium transition-colors"
              >
                <Plus className="w-5 h-5" />
                <span>Request WFH</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Stats Overview */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-600">Successful Accesses</p>
              <p className="text-3xl font-bold text-green-600">{successfulAccesses}</p>
            </div>
            <div className="p-3 bg-green-100 rounded-lg">
              <CheckCircle className="w-6 h-6 text-green-600" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-600">Success Rate</p>
              <p className="text-3xl font-bold text-blue-600">{successRate}%</p>
            </div>
            <div className="p-3 bg-blue-100 rounded-lg">
              <TrendingUp className="w-6 h-6 text-blue-600" />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-600">WFH Status</p>
              <p className={`text-lg font-bold ${user?.work_from_home_allowed ? 'text-green-600' : 'text-orange-600'}`}>
                {user?.work_from_home_allowed ? 'Allowed' : 'Office Only'}
              </p>
            </div>
            <div className={`p-3 rounded-lg ${user?.work_from_home_allowed ? 'bg-green-100' : 'bg-orange-100'}`}>
              <Home className={`w-6 h-6 ${user?.work_from_home_allowed ? 'text-green-600' : 'text-orange-600'}`} />
            </div>
          </div>
        </div>
      </div>

      {/* Access Conditions Status */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
        <h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center">
          <Shield className="w-5 h-5 mr-2 text-blue-600" />
          Access Conditions
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="flex items-center space-x-3 p-3 bg-green-50 rounded-lg">
            <CheckCircle className="w-5 h-5 text-green-600" />
            <div>
              <p className="text-sm font-medium text-green-800">Authentication</p>
              <p className="text-xs text-green-600">Verified</p>
            </div>
          </div>

          {user?.work_from_home_allowed ? (
            <div className="flex items-center space-x-3 p-3 bg-green-50 rounded-lg">
              <Home className="w-5 h-5 text-green-600" />
              <div>
                <p className="text-sm font-medium text-green-800">Work from Home</p>
                <p className="text-xs text-green-600">Allowed</p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center space-x-3 p-3 bg-blue-50 rounded-lg">
                <MapPin className="w-5 h-5 text-blue-600" />
                <div>
                  <p className="text-sm font-medium text-blue-800">Location</p>
                  <p className="text-xs text-blue-600">Required</p>
                </div>
              </div>

              <div className="flex items-center space-x-3 p-3 bg-blue-50 rounded-lg">
                <Wifi className="w-5 h-5 text-blue-600" />
                <div>
                  <p className="text-sm font-medium text-blue-800">WiFi Network</p>
                  <p className="text-xs text-blue-600">Required</p>
                </div>
              </div>

              <div className="flex items-center space-x-3 p-3 bg-blue-50 rounded-lg">
                <Clock className="w-5 h-5 text-blue-600" />
                <div>
                  <p className="text-sm font-medium text-blue-800">Working Hours</p>
                  <p className="text-xs text-blue-600">Required</p>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* WFH Requests Status */}
      {dashboardData?.wfh_requests?.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
          <h2 className="text-xl font-semibold text-gray-900 mb-4 flex items-center">
            <Calendar className="w-5 h-5 mr-2 text-orange-600" />
            Work From Home Requests
          </h2>
          <div className="space-y-3">
            {dashboardData.wfh_requests.slice(0, 3).map((request, index) => (
              <div key={index} className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                <div className="flex items-center space-x-4">
                  <div className={`p-2 rounded-full ${request.approved ? 'bg-green-100' : 'bg-yellow-100'}`}>
                    {request.approved ? (
                      <CheckCircle className="w-5 h-5 text-green-600" />
                    ) : (
                      <Clock className="w-5 h-5 text-yellow-600" />
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-gray-900">
                      {request.approved ? 'Approved' : 'Pending Approval'}
                    </p>
                    <p className="text-xs text-gray-500">
                      {new Date(request.start_date).toLocaleDateString()} - {new Date(request.end_date).toLocaleDateString()}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">
                      Reason: {request.reason.length > 50 ? `${request.reason.substring(0, 50)}...` : request.reason}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-500">
                    Requested: {new Date(request.requested_at).toLocaleDateString()}
                  </p>
                  {request.approved && (
                    <p className="text-xs text-green-600 font-medium">
                      Approved: {new Date(request.approved_at).toLocaleDateString()}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
          {dashboardData.wfh_requests.length > 3 && (
            <div className="mt-4 text-center">
              <Link
                to="/employee/wfh-request"
                className="text-blue-600 hover:text-blue-800 text-sm font-medium"
              >
                View all requests →
              </Link>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-1 gap-6">
        {/* Recent Activity */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200">
          <div className="p-6 border-b border-gray-200">
            <h2 className="text-xl font-semibold text-gray-900 flex items-center">
              <Activity className="w-5 h-5 mr-2 text-purple-600" />
              Recent Activity
            </h2>
          </div>
          <div className="p-6">
            {dashboardData?.recent_logs?.length > 0 ? (
              <div className="space-y-3">
                {dashboardData.recent_logs.map((log, index) => (
                  <div key={index} className="flex items-center space-x-3">
                    <div className={`p-2 rounded-full ${log.success ? 'bg-green-100' : 'bg-red-100'}`}>
                      {log.success ? (
                        <CheckCircle className="w-4 h-4 text-green-600" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600" />
                      )}
                    </div>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-gray-900 capitalize">{log.action.replace('_', ' ')}</p>
                      <p className="text-xs text-gray-500">
                        {new Date(log.timestamp).toLocaleString()}
                        {log.reason && ` • ${log.reason}`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 text-center py-4">No recent activity</p>
            )}
          </div>
        </div>
      </div>

      {/* Security Notice */}
      <div className="bg-gradient-to-r from-yellow-50 to-orange-50 border border-yellow-200 rounded-xl p-6">
        <div className="flex items-start space-x-3">
          <AlertCircle className="w-6 h-6 text-yellow-600 mt-0.5" />
          <div>
            <h3 className="text-lg font-medium text-yellow-800">Security Reminder</h3>
            <p className="text-sm text-yellow-700 mt-2">
              All access is monitored and encrypted. Ensure your workspace meets security requirements.
              {user?.work_from_home_allowed 
                ? ' Your work-from-home access is approved - you can work securely from any location.'
                : ' If you need to work remotely, request work-from-home approval from your administrator.'
              }
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

