import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Camera, CheckCircle, ArrowLeft, Users, AlertCircle, Upload, Trash2, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import { adminAPI } from '../../services/api';

export default function FaceRegistration() {
  const [employees, setEmployees] = useState([]);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [capturedImages, setCapturedImages] = useState([]);
  const [stream, setStream] = useState(null);
  const [showCamera, setShowCamera] = useState(false);
  const [loading, setLoading] = useState(false);
  
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const navigate = useNavigate();

  const MIN_IMAGES = 5;

  useEffect(() => {
    fetchEmployees();
    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, []);

  // Attach stream to video element when camera is shown
  useEffect(() => {
    if (showCamera && stream && videoRef.current) {
      console.log('[FACE-REGISTRATION] Attaching stream to video element');
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(err => {
        console.error('[FACE-REGISTRATION] Play error:', err);
      });
    }
  }, [showCamera, stream]);

  const fetchEmployees = async () => {
    try {
      const response = await adminAPI.getEmployees();
      setEmployees(response.data || []);
    } catch (error) {
      toast.error('Failed to load employees');
    }
  };

  const startCamera = async () => {
    try {
      console.log('[FACE-REGISTRATION] Requesting camera access');
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      
      console.log('[FACE-REGISTRATION] Camera stream obtained, attaching via useEffect');
      setStream(mediaStream);
      setShowCamera(true);
      toast.success('Camera started');
    } catch (err) {
      toast.error('Cannot access camera. Please check permissions.');
      console.error('[FACE-REGISTRATION] Camera error:', err);
    }
  };

  const captureFromCamera = () => {
    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext('2d');
      canvasRef.current.width = videoRef.current.videoWidth;
      canvasRef.current.height = videoRef.current.videoHeight;
      
      context.drawImage(videoRef.current, 0, 0);
      const imageData = canvasRef.current.toDataURL('image/jpeg');
      
      setCapturedImages([...capturedImages, imageData]);
      toast.success(`Image captured (${capturedImages.length + 1}/${MIN_IMAGES})`);
    }
  };

  const uploadImages = (e) => {
    const files = Array.from(e.target.files || []);
    let processed = 0;

    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (event) => {
        setCapturedImages(prev => [...prev, event.target.result]);
        processed++;
        if (processed === files.length) {
          toast.success(`${files.length} images uploaded`);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const removeImage = (idx) => {
    setCapturedImages(capturedImages.filter((_, i) => i !== idx));
  };

  const registerFace = async () => {
    if (!selectedEmployee) {
      toast.error('Please select an employee');
      return;
    }

    if (capturedImages.length < MIN_IMAGES) {
      toast.error(`At least ${MIN_IMAGES} images required`);
      return;
    }

    setLoading(true);
    try {
      const response = await adminAPI.registerFace({
        user_id: selectedEmployee.id,
        images: capturedImages,
      });

      toast.success(`Face registered successfully for ${selectedEmployee.name}`);

      // Reset
      setCapturedImages([]);
      setSelectedEmployee(null);
      setShowCamera(false);

      if (stream) {
        stream.getTracks().forEach(track => track.stop());
        setStream(null);
      }
    } catch (err) {
      let errorMsg = 'Face registration failed';
      
      // Handle both string and object error details
      if (err.response?.data?.detail) {
        if (typeof err.response.data.detail === 'string') {
          errorMsg = err.response.data.detail;
        } else if (Array.isArray(err.response.data.detail)) {
          // Pydantic validation error with array of errors
          errorMsg = err.response.data.detail[0]?.msg || 'Validation failed';
        }
      }
      
      toast.error(errorMsg);
      console.error('Registration error:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => navigate('/admin')}
            className="flex items-center text-gray-600 hover:text-gray-800 mb-4 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Dashboard
          </button>

          <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
            <div className="flex items-center space-x-3 mb-2">
              <Camera className="w-8 h-8 text-blue-600" />
              <h1 className="text-3xl font-bold text-gray-900">Face Registration</h1>
            </div>
            <p className="text-gray-600">
              Register employee faces using multiple images for improved accuracy
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Panel - Instructions & Employee Selection */}
          <div className="lg:col-span-1 space-y-6">
            {/* Requirements */}
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-6">
              <h3 className="font-bold text-lg text-gray-900 mb-4">Requirements</h3>
              <ul className="space-y-3 text-sm">
                <li className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>Minimum <strong>{MIN_IMAGES} images</strong></span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>Clear, well-lit photos</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>Face centered in frame</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-600 font-bold">•</span>
                  <span>Varied expressions</span>
                </li>
              </ul>
            </div>

            {/* Employee Selection */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <h2 className="text-lg font-semibold text-gray-900 mb-4 flex items-center">
                <Users className="w-5 h-5 mr-2" />
                Select Employee
              </h2>

              <div className="space-y-2 max-h-96 overflow-y-auto">
                {employees.length > 0 ? (
                  employees.map((emp) => (
                    <button
                      key={emp.id}
                      onClick={() => setSelectedEmployee(emp)}
                      className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                        selectedEmployee?.id === emp.id
                          ? 'bg-blue-50 border-blue-300'
                          : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                      }`}
                    >
                      <p className="font-medium text-gray-900">{emp.name}</p>
                      <p className="text-xs text-gray-500">{emp.email}</p>
                    </button>
                  ))
                ) : (
                  <p className="text-sm text-gray-500 text-center py-4">No employees</p>
                )}
              </div>
            </div>
          </div>

          {/* Right Panel - Capture & Register */}
          <div className="lg:col-span-2 space-y-6">
            {/* Camera Section */}
            {showCamera && (
              <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 space-y-4">
                <h3 className="font-semibold text-lg">Camera Capture</h3>
                
                <div className="bg-gray-900 rounded-lg overflow-hidden relative aspect-video">
                  <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  <div className="absolute inset-0 border-4 border-blue-500 rounded-lg opacity-50"></div>
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={captureFromCamera}
                    disabled={loading}
                    className="flex-1 bg-blue-600 text-white py-2 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    Capture
                  </button>
                  <button
                    onClick={() => {
                      setShowCamera(false);
                      if (stream) {
                        stream.getTracks().forEach(track => track.stop());
                        setStream(null);
                      }
                    }}
                    className="flex-1 bg-gray-300 text-gray-700 py-2 rounded-lg font-semibold hover:bg-gray-400"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}

            {/* Capture Options */}
            {!showCamera && (
              <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 space-y-4">
                <h3 className="font-semibold text-lg">Capture Images</h3>
                
                <div className="grid grid-cols-2 gap-4">
                  <button
                    onClick={startCamera}
                    disabled={!selectedEmployee}
                    className="bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Camera className="w-5 h-5" />
                    Camera
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!selectedEmployee}
                    className="bg-indigo-600 text-white py-3 rounded-lg font-semibold hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Upload className="w-5 h-5" />
                    Upload
                  </button>
                </div>
                
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={uploadImages}
                  className="hidden"
                />
              </div>
            )}

            {/* Images Preview */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-lg">Captured Images</h3>
                <span className={`text-sm font-semibold px-3 py-1 rounded-full ${
                  capturedImages.length >= MIN_IMAGES
                    ? 'bg-green-100 text-green-800'
                    : 'bg-yellow-100 text-yellow-800'
                }`}>
                  {capturedImages.length}/{MIN_IMAGES}
                </span>
              </div>

              {capturedImages.length === 0 ? (
                <p className="text-gray-500 text-center py-8">No images yet</p>
              ) : (
                <div className="grid grid-cols-3 gap-4">
                  {capturedImages.map((img, idx) => (
                    <div key={idx} className="relative group rounded-lg overflow-hidden bg-gray-100">
                      <img src={img} alt={`Image ${idx + 1}`} className="w-full h-32 object-cover" />
                      <button
                        onClick={() => removeImage(idx)}
                        className="absolute top-2 right-2 bg-red-500 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <div className="absolute bottom-1 right-1 bg-black text-white text-xs px-2 py-1 rounded">{idx + 1}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Register Button */}
            <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
              <button
                onClick={registerFace}
                disabled={loading || capturedImages.length < MIN_IMAGES || !selectedEmployee}
                className={`w-full py-3 rounded-lg font-semibold transition-colors flex items-center justify-center gap-2 ${
                  capturedImages.length >= MIN_IMAGES && selectedEmployee
                    ? 'bg-green-600 text-white hover:bg-green-700'
                    : 'bg-gray-300 text-gray-600 cursor-not-allowed'
                }`}
              >
                {loading ? (
                  <>
                    <Loader className="w-5 h-5 animate-spin" />
                    Registering...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-5 h-5" />
                    Register Face
                  </>
                )}
              </button>

              {capturedImages.length < MIN_IMAGES && capturedImages.length > 0 && (
                <p className="text-sm text-yellow-600 mt-3 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  Need {MIN_IMAGES - capturedImages.length} more {MIN_IMAGES - capturedImages.length === 1 ? 'image' : 'images'}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
