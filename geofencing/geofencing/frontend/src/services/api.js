import axios from 'axios';

/* =============================
   BASE CONFIG
============================= */

const API_BASE_URL =
  process.env.REACT_APP_API_URL || 'http://localhost:8000';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  // 60 s — DeepFace model warm-up on first call can take 20-30 s
  timeout: 60000,
});

/* =============================
   REQUEST INTERCEPTOR
============================= */
api.interceptors.request.use(
  (config) => {
    // Only set token if Authorization header is not already set
    // This prevents overriding temporary tokens (e.g., tempFaceToken)
    if (!config.headers.Authorization) {
      const token = localStorage.getItem('token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

/* =============================
   RESPONSE INTERCEPTOR
============================= */
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const detail = error.response?.data?.detail || '';

    // Auto logout on auth failure
    if (
      status === 401 &&
      (detail.toLowerCase().includes('token') ||
        detail.toLowerCase().includes('unauthorized'))
    ) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = '/';
    }

    return Promise.reject(error);
  }
);

/* =============================
   AUTH APIs
============================= */
export const authAPI = {
  login: (data) =>
    api.post('/auth/login', data),

  verifyOTP: (data) =>
    api.post('/auth/verify-otp', data),

  resendOTP: (data) =>
    api.post('/auth/resend-otp', data),

  // Face Verification — 90 s timeout: DeepFace may need to download/load model weights
  verifyFace: (data) =>
    api.post('/auth/face/verify', data, { timeout: 90000 }),

  registerFace: (data) =>
    api.post('/auth/face/register', data, { timeout: 90000 }),

  // Face Login - New endpoint for biometric authentication
  faceLogin: (data) =>
    api.post('/auth/face/login', data, { timeout: 90000 }),

  // Face Verification after OTP - Complete login after OTP with face verification
  verifyFaceAfterOTP: (data, tempToken) => {
    const config = {
      timeout: 90000,
      headers: {
        'Authorization': `Bearer ${tempToken}`
      }
    };
    return api.post('/auth/face/verify-after-otp', data, config);
  },

  getFaceStatus: () =>
    api.get('/auth/face/status'),

  // Device Fingerprint
  registerDevice: (data) =>
    api.post('/auth/device/register', data),

  verifyDevice: (data) =>
    api.post('/auth/device/verify', data),

  listDevices: () =>
    api.get('/auth/device/list'),

  revokeDevice: (deviceId) =>
    api.delete(`/auth/device/${deviceId}`),

  // WiFi SSID Detection
  getWiFiSSID: () =>
    api.get('/auth/wifi-ssid'),

  // Secure File Streaming
  getStreamToken: (fileId) =>
    api.post(`/api/files/stream-token/${fileId}`),

  getFilePreview: (fileId) =>
    api.get(`/api/files/preview/${fileId}`),

  checkEditPermission: (fileId) =>
    api.get(`/api/files/can-edit/${fileId}`),

  saveFile: (fileId, content) =>
    api.put(`/api/files/save/${fileId}`, { content }),
};

/* =============================
   ADMIN APIs
============================= */
export const adminAPI = {
  getDashboard: () =>
    api.get('/admin/dashboard'),

  getEmployees: () =>
    api.get('/admin/employees'),

  getEmployee: (employeeId) =>
    api.get(`/admin/employee/${employeeId}`),

  addEmployee: (data) =>
    api.post('/admin/add-employee', data),

  editEmployee: (employeeId, data) =>
    api.put(`/admin/edit-employee/${employeeId}`, data),

  deleteEmployee: (employeeId) =>
    api.delete(`/admin/employee/${employeeId}`),

  approveWFH: (requestId) =>
    api.post(`/admin/approve-wfh/${requestId}`),

  rejectWFH: (requestId) =>
    api.post(`/admin/reject-wfh/${requestId}`),

  getFiles: () =>
    api.get('/admin/files'),

  getFileDetails: (fileId) =>
    api.get(`/admin/files/${fileId}`),

  uploadFile: (formData, onProgress) =>
    api.post('/admin/upload-file', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      onUploadProgress: onProgress
        ? (e) => onProgress(Math.round((e.loaded / e.total) * 100))
        : undefined,
    }),

  streamFile: (fileId) =>
    api.get(`/admin/stream-file/${fileId}`, { responseType: 'blob' }),

  deleteFile: (fileId) =>
    api.delete(`/admin/file/${fileId}`),

  getAccessLogs: () =>
    api.get('/admin/access-logs'),

  getSettings: () =>
    api.get('/admin/settings'),

  resetLogs: () =>
    api.post('/admin/settings/reset-logs'),

  clearOldFiles: (days) =>
    api.post('/admin/settings/clear-old-files', { days }),

  // Face Recognition
  registerFace: (data) =>
    api.post('/admin/face/register', data, { timeout: 90000 }),

  registerAdminFace: (data) =>
    api.post('/admin/face/register-admin', data, { timeout: 90000 }),

  updateFace: (userId, data) =>
    api.put(`/admin/face/update/${userId}`, data, { timeout: 90000 }),

  deleteFace: (userId) =>
    api.delete(`/admin/face/delete/${userId}`),

  getFaceStatus: (userId) =>
    api.get(`/admin/face/status/${userId}`),
};

/* =============================
   EMPLOYEE APIs
============================= */
export const employeeAPI = {
  getDashboard: () =>
    api.get('/employee/dashboard'),

  getFiles: () =>
    api.get('/employee/files'),

  uploadFile: (file, onProgress) => {
    const formData = new FormData();
    formData.append('file', file);
    const ext = file.name.split('.').pop().toLowerCase();
    return api.post(
      `/api/files/upload?file_name=${encodeURIComponent(file.name)}&file_type=${encodeURIComponent(ext)}&classification=normal`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: onProgress
          ? (e) => onProgress(Math.round((e.loaded / e.total) * 100))
          : undefined,
      }
    );
  },

  saveFile: (fileId, data) =>
    api.put(`/employee/save-file/${fileId}`, data),

  accessFile: (data, config) =>
    api.post('/employee/access-file', data, config),

  accessFileForViewing: (data, config) =>
    api.post('/api/files/access', data, config),

  requestWFH: (data) =>
    api.post('/employee/request-work-from-home', data),

  renameFile: (fileId, newFilename) => {
    const formData = new FormData();
    formData.append('new_filename', newFilename);

    return api.put(
      `/employee/rename-file/${fileId}`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
  },

  deleteFile: (fileId) =>
    api.delete(`/employee/delete-file/${fileId}`),

  openTextFile: (fileId) =>
    api.get(`/employee/open-text-file/${fileId}`),

  saveTextFile: (fileId, content) => {
    const formData = new FormData();
    formData.append('content', content);

    return api.put(
      `/employee/save-text-file/${fileId}`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } }
    );
  },

  detectWiFi: () =>
    api.get('/employee/wifi-detect'),
};

/* =============================
   AI / ANALYTICS APIs  ✅ FIXED
============================= */
export const aiAPI = {
  // List employees for AI monitoring
  getEmployees: () =>
    api.get('/admin/ai-monitoring/employees'),

  // Analyze employee behavior
  analyzeEmployee: (employeeId) =>
    api.get(`/admin/ai-monitoring/analyze/${employeeId}`),
};

/* =============================
   GENERIC API CALL
============================= */
export const apiCall = (method, endpoint, data = null) => {
  if (method === 'GET') {
    return api.get(endpoint);
  } else if (method === 'POST') {
    return api.post(endpoint, data);
  } else if (method === 'PUT') {
    return api.put(endpoint, data);
  } else if (method === 'DELETE') {
    return api.delete(endpoint);
  }
  return Promise.reject(new Error(`Unsupported method: ${method}`));
};

export default api;
