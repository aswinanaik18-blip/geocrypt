import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, Upload, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import { authAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

export default function FaceLogin() {
  const [step, setStep] = useState('initial'); // initial, camera, preview, loading
  const [stream, setStream] = useState(null);
  const [capturedImage, setCapturedImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const navigate = useNavigate();
  const { login } = useAuth();

  // Start camera
  const startCamera = async () => {
    try {
      setError(null);
      console.log('[FACE-LOGIN] Requesting camera access');
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      
      console.log('[FACE-LOGIN] Camera stream obtained, attaching via useEffect');
      setStream(mediaStream);
      setStep('camera');
    } catch (err) {
      setError('Cannot access camera. Please check permissions.');
      console.error('[FACE-LOGIN] Camera access error:', err);
      toast.error('Camera access denied');
    }
  };

  // Capture photo
  const capturePhoto = () => {
    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext('2d');
      canvasRef.current.width = videoRef.current.videoWidth;
      canvasRef.current.height = videoRef.current.videoHeight;
      
      context.drawImage(videoRef.current, 0, 0);
      const imageData = canvasRef.current.toDataURL('image/jpeg');
      
      setCapturedImage(imageData);
      setStep('preview');
      
      // Stop stream
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
        setStream(null);
      }
    }
  };

  // Verify face
  const verifyFace = async () => {
    if (!capturedImage) return;

    setLoading(true);
    try {
      const response = await authAPI.faceLogin({ image: capturedImage });
      console.log('Face login response:', response.data);

      if (response.data.status === 'success') {
        // Store token and user
        const { token, user_id, email, name, role } = response.data;

        login(
          { id: user_id, email, name, role },
          token
        );

        toast.success(`Welcome ${name || email}!`);

        // Navigate to dashboard
        if (role === 'admin') {
          navigate('/admin');
        } else {
          navigate('/employee');
        }
      } else {
        setError(response.data.message || 'Face not recognized');
        toast.error(response.data.message || 'Face authentication failed');
        setStep('preview');
      }
    } catch (err) {
      const errorMsg = err.response?.data?.detail || 'Face authentication failed';
      setError(errorMsg);
      toast.error(errorMsg);
    } finally {
      setLoading(false);
    }
  };

  // Retake photo
  const retakePhoto = () => {
    setCapturedImage(null);
    setError(null);
    setStep('camera');
    startCamera();
  };

  // Go back
  const goBack = () => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
    navigate('/');
  };

  useEffect(() => {
    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [stream]);

  // Attach stream to video element when stream changes
  useEffect(() => {
    if (stream && videoRef.current && step === 'camera') {
      console.log('[FACE-LOGIN] Attaching stream to video element');
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(err => {
        console.error('[FACE-LOGIN] Video play error:', err);
      });
    }
  }, [stream, step]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
      <div className="max-w-2xl w-full">
        <div className="bg-white rounded-2xl shadow-xl p-8">
          {/* Header */}
          <div className="text-center mb-8">
            <div className="flex justify-center mb-4">
              <div className="p-3 bg-blue-100 rounded-full">
                <Camera className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-bold text-gray-900 mb-2">Face Authentication</h1>
            <p className="text-gray-600">Use your face to securely login to GeoCrypt</p>
          </div>

          {/* Content */}
          {step === 'initial' && (
            <div className="space-y-6">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-6">
                <h3 className="font-semibold text-gray-900 mb-3">How it works:</h3>
                <ol className="space-y-2 text-sm text-gray-700">
                  <li>✓ Click "Start Camera" button below</li>
                  <li>✓ Position your face in the frame</li>
                  <li>✓ Capture a clear photo</li>
                  <li>✓ Verify and authenticate</li>
                </ol>
              </div>

              <button
                onClick={startCamera}
                className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 transition-colors flex items-center justify-center gap-2"
              >
                <Camera className="w-5 h-5" />
                Start Camera
              </button>

              <button
                onClick={goBack}
                className="w-full bg-gray-200 text-gray-700 py-2 rounded-lg font-semibold hover:bg-gray-300 transition-colors"
              >
                Back to Login
              </button>
            </div>
          )}

          {step === 'camera' && (
            <div className="space-y-6">
              <div className="bg-gray-900 rounded-lg overflow-hidden relative">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full aspect-video object-cover"
                />
                <div className="absolute inset-0 border-4 border-blue-500 rounded-lg pointer-events-none flex items-center justify-center">
                  <div clasName="text-white text-center">
                    <p className="text-xl font-bold">Position your face in the center</p>
                  </div>
                </div>
              </div>

              <div className="flex gap-4">
                <button
                  onClick={capturePhoto}
                  className="flex-1 bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 transition-colors"
                >
                  Capture Photo
                </button>
                <button
                  onClick={goBack}
                  className="flex-1 bg-gray-200 text-gray-700 py-3 rounded-lg font-semibold hover:bg-gray-300 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-6">
              <div className="rounded-lg overflow-hidden border-4 border-blue-200">
                <img src={capturedImage} alt="Captured face" className="w-full" />
              </div>

              {error && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                  <p className="text-red-700 text-sm">{error}</p>
                </div>
              )}

              <div className="flex gap-4">
                <button
                  onClick={verifyFace}
                  disabled={loading}
                  className="flex-1 bg-green-600 text-white py-3 rounded-lg font-semibold hover:bg-green-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <>
                      <Loader className="w-5 h-5 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    'Verify Face'
                  )}
                </button>
                <button
                  onClick={retakePhoto}
                  disabled={loading}
                  className="flex-1 bg-gray-200 text-gray-700 py-3 rounded-lg font-semibold hover:bg-gray-300 transition-colors disabled:opacity-50"
                >
                  Retake Photo
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Hidden canvas for image capture */}
        <canvas ref={canvasRef} className="hidden" />
      </div>
    </div>
  );
}
