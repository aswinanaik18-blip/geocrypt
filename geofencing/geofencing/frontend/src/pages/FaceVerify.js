import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Camera, Shield, ArrowLeft, Loader, CheckCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { authAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';

export default function FaceVerify() {
  const [step, setStep] = useState('camera'); // camera, preview, verifying, success
  const [stream, setStream] = useState(null);
  const [capturedImage, setCapturedImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [verificationResult, setVerificationResult] = useState(null);
  
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  const tempToken = localStorage.getItem('tempFaceToken');
  const pendingUserStr = localStorage.getItem('pendingUser');
  const pendingUser = pendingUserStr ? JSON.parse(pendingUserStr) : null;

  // Redirect if no temporary token
  useEffect(() => {
    if (!tempToken || !pendingUser) {
      navigate('/');
      return;
    }

    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [tempToken, pendingUser, navigate, stream]);

  // Start camera on mount
  useEffect(() => {
    if (step === 'camera') {
      startCamera();
    }
  }, [step]);

  // Attach stream to video element when stream changes
  useEffect(() => {
    if (stream && videoRef.current && step === 'camera') {
      console.log('[FACE-VERIFY] Attaching stream to video element');
      videoRef.current.srcObject = stream;
      videoRef.current.play().catch(err => {
        console.error('[FACE-VERIFY] Video play error:', err);
      });
    }
  }, [stream, step]);

  const startCamera = async () => {
    try {
      setError(null);
      console.log('[FACE-VERIFY] Requesting camera access');
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      
      console.log('[FACE-VERIFY] Camera stream obtained, attaching via useEffect');
      setStream(mediaStream);
    } catch (err) {
      setError('Cannot access camera. Please check permissions.');
      console.error('[FACE-VERIFY] Camera access error:', err);
      toast.error('Camera access denied');
    }
  };

  const capturePhoto = () => {
    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext('2d');
      canvasRef.current.width = videoRef.current.videoWidth;
      canvasRef.current.height = videoRef.current.videoHeight;
      
      context.drawImage(videoRef.current, 0, 0);
      const imageData = canvasRef.current.toDataURL('image/jpeg');
      
      setCapturedImage(imageData);
      
      // Stop camera stream
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
      
      setStep('preview');
    }
  };

  const retakePhoto = () => {
    setCapturedImage(null);
    setStep('camera');
  };

  const verifyFace = async () => {
    if (!capturedImage) {
      toast.error('No image captured');
      return;
    }

    setLoading(true);
    setStep('verifying');
    
    try {
      const response = await authAPI.verifyFaceAfterOTP(
        { image: capturedImage },
        tempToken
      );
      
      console.log('Face verification response:', response.data);
      
      // Construct user object from flat response structure
      const user = {
        id: response.data.user_id,
        email: response.data.email,
        name: response.data.name,
        role: response.data.role,
      };
      const token = response.data.token;
      
      // Store token and user using AuthContext
      login(user, token);
      
      setVerificationResult({
        status: 'success',
        message: 'Face verified successfully!',
        confidence: response.data.confidence,
      });
      
      setStep('success');
      
      toast.success('Face verified! Logging you in...');
      
      // Redirect after a brief delay
      setTimeout(() => {
        localStorage.removeItem('tempFaceToken');
        localStorage.removeItem('pendingUser');
        
        if (user.role === 'admin') {
          navigate('/admin');
        } else if (user.role === 'employee') {
          navigate('/employee');
        } else {
          navigate('/');
        }
      }, 1500);
      
    } catch (error) {
      console.error('Face verification error:', error);
      setStep('preview');
      toast.error(error.response?.data?.detail || 'Face verification failed. Please try again.');
      setError(error.response?.data?.detail || 'Face verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
    }
    localStorage.removeItem('tempFaceToken');
    localStorage.removeItem('pendingUser');
    navigate('/');
  };

  if (!tempToken || !pendingUser) {
    return null;
  }

  return (
    <div className="min-h-screen flex">
      {/* Left Panel */}
      <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-purple-600 via-purple-700 to-purple-800 text-white flex-col justify-center items-center p-12 relative overflow-hidden">
        <div className="absolute inset-0 bg-black bg-opacity-20"></div>
        <div className="relative z-10 text-center">
          <div className="mb-8">
            <Camera className="w-20 h-20 mx-auto mb-4 text-purple-200" />
            <h1 className="text-5xl font-bold tracking-wide mb-4">GeoCrypt</h1>
            <p className="text-xl opacity-90 text-center max-w-md mx-auto leading-relaxed">
              Face Recognition Authentication
            </p>
          </div>

          <div className="bg-white bg-opacity-10 backdrop-blur-sm rounded-lg p-6 mt-8">
            <h3 className="text-lg font-semibold mb-2">Verification Steps</h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-center">
                <div className="w-2 h-2 bg-green-400 rounded-full mr-3"></div>
                <span>✓ Password Verified</span>
              </div>
              <div className="flex items-center">
                <div className="w-2 h-2 bg-green-400 rounded-full mr-3"></div>
                <span>✓ OTP Verified</span>
              </div>
              <div className="flex items-center">
                <div className="w-2 h-2 bg-purple-400 rounded-full mr-3 animate-pulse"></div>
                <span>○ Face Verification</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Panel - Face Verification */}
      <div className="w-full lg:w-1/2 flex flex-col justify-center px-8 lg:px-16 bg-gray-50">
        <div className="max-w-md w-full mx-auto">
          <button
            onClick={handleBack}
            className="flex items-center text-gray-600 hover:text-gray-800 mb-6 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back
          </button>

          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold text-gray-900 mb-2">Face Verification</h2>
            <p className="text-gray-600">
              Look directly at the camera to complete your login
            </p>
          </div>

          {/* Camera Feed or Preview */}
          {step === 'camera' && (
            <div className="space-y-4">
              {error ? (
                <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-center">
                  <p className="text-red-700 text-sm mb-3">{error}</p>
                  <button
                    onClick={startCamera}
                    className="w-full bg-blue-600 text-white py-2 px-4 rounded-lg font-medium hover:bg-blue-700 transition-colors"
                  >
                    Retry Camera Access
                  </button>
                </div>
              ) : (
                <>
                  <div className="bg-gray-900 rounded-lg overflow-hidden aspect-video relative">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 border-4 border-purple-500 opacity-50"></div>
                  </div>
                  <button
                    onClick={capturePhoto}
                    className="w-full bg-purple-600 text-white py-3 px-4 rounded-lg font-medium hover:bg-purple-700 focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 transition-all flex items-center justify-center"
                  >
                    <Camera className="w-5 h-5 mr-2" />
                    Capture Photo
                  </button>
                </>
              )}
            </div>
          )}

          {/* Preview and Verification */}
          {step === 'preview' && capturedImage && (
            <div className="space-y-4">
              <div className="rounded-lg overflow-hidden aspect-video bg-gray-900">
                <img
                  src={capturedImage}
                  alt="Captured face"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={retakePhoto}
                  className="flex-1 border-2 border-gray-300 text-gray-700 py-3 px-4 rounded-lg font-medium hover:border-gray-400 transition-colors"
                >
                  Retake
                </button>
                <button
                  onClick={verifyFace}
                  disabled={loading}
                  className="flex-1 bg-purple-600 text-white py-3 px-4 rounded-lg font-medium hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center"
                >
                  {loading ? (
                    <>
                      <Loader className="w-5 h-5 mr-2 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    'Verify Face'
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Verifying State */}
          {step === 'verifying' && (
            <div className="flex flex-col items-center justify-center space-y-4">
              <div className="w-16 h-16 border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin"></div>
              <p className="text-gray-600 text-center">
                Processing your face...
              </p>
            </div>
          )}

          {/* Success State */}
          {step === 'success' && (
            <div className="flex flex-col items-center justify-center space-y-4">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center">
                <CheckCircle className="w-10 h-10 text-green-600" />
              </div>
              <p className="text-green-700 font-medium text-center">
                Face verified successfully!
              </p>
              {verificationResult && verificationResult.confidence && (
                <p className="text-sm text-gray-600">
                  Confidence: {(verificationResult.confidence * 100).toFixed(1)}%
                </p>
              )}
              <p className="text-sm text-gray-500 text-center">
                Redirecting to dashboard...
              </p>
            </div>
          )}

          <div className="mt-8 text-center">
            <p className="text-xs text-gray-500">
              Your face is securely verified using encrypted biometric technology
            </p>
          </div>
        </div>
      </div>

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
