import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, CameraOff, AlertCircle, RefreshCw } from 'lucide-react';

interface QRCodeCameraScannerProps {
  onScanSuccess: (decodedText: string) => void;
  onScanError?: (errorMessage: string) => void;
  active: boolean;
}

export default function QRCodeCameraScanner({
  onScanSuccess,
  onScanError,
  active
}: QRCodeCameraScannerProps) {
  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [isScannerRunning, setIsScannerRunning] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const qrCodeInstanceRef = useRef<Html5Qrcode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastScannedRef = useRef<{ text: string; time: number }>({ text: '', time: 0 });
  const readerId = 'qrcode-camera-reader';

  // Initialize and unlock AudioContext on any user gesture
  useEffect(() => {
    const unlockAudio = () => {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx && !audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
          audioCtxRef.current.resume();
        }
      } catch (e) {
        console.warn("Audio unlock gesture failed:", e);
      }
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };

    window.addEventListener('click', unlockAudio, { passive: true });
    window.addEventListener('touchstart', unlockAudio, { passive: true });
    return () => {
      window.removeEventListener('click', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  // Play audio feedback on scan
  const playBeep = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(1200, ctx.currentTime); // high beep
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
      osc.stop(ctx.currentTime + 0.12);
      
      // Haptic vibration feedback
      if (navigator.vibrate) {
        navigator.vibrate(120);
      }
    } catch (e) {
      console.warn("Audio/Vibe feedback failed:", e);
    }
  };

  // Fetch cameras on mount
  useEffect(() => {
    if (!active) return;

    Html5Qrcode.getCameras()
      .then((devices) => {
        setHasCameraPermission(true);
        if (devices && devices.length > 0) {
          // Strictly filter to back/rear/environment cameras
          const backCameras = devices.filter(d => {
            const label = d.label.toLowerCase();
            if (!label) return true; // allow empty labels initially (permission not yet granted)
            return (
              label.includes('back') || 
              label.includes('environment') ||
              label.includes('rear') ||
              label.includes('facing back') ||
              label.includes('camera 0') ||
              label.includes('camera 2') ||
              label.includes('main')
            );
          });
          
          const filtered = backCameras.length > 0 ? backCameras : devices;
          setCameras(filtered);
          
          // Auto select back camera
          const backCamera = filtered.find(d => {
            const label = d.label.toLowerCase();
            return (
              label.includes('back') || 
              label.includes('environment') ||
              label.includes('rear') ||
              label.includes('facing back')
            );
          });
          setSelectedCameraId(backCamera ? backCamera.id : filtered[0].id);
        } else {
          setErrorMessage('No cameras found on this device.');
        }
      })
      .catch((err) => {
        console.error('Error getting cameras', err);
        setHasCameraPermission(false);
        setErrorMessage('Camera access denied. Please allow camera permissions in your browser.');
      });
  }, [active]);

  // Start / Stop scanner when active state or selected camera changes
  useEffect(() => {
    if (!active) {
      stopScanner();
      return;
    }

    startScanner();

    return () => {
      stopScanner();
    };
  }, [active, selectedCameraId]);

  const startScanner = async () => {
    try {
      setErrorMessage('');
      
      // If there's an existing scanner instance, stop and clear it first
      if (qrCodeInstanceRef.current) {
        await stopScanner();
      }

      // Create a brand new instance
      const html5QrCode = new Html5Qrcode(readerId);
      qrCodeInstanceRef.current = html5QrCode;

      const config = {
        fps: 8, // Optimized frequency for QR codes
        qrbox: (width: number, height: number) => {
          // A square box is ideal for QR codes on mobile and desktop
          const side = Math.min(width * 0.65, height * 0.65, 220);
          return {
            width: side,
            height: side
          };
        },
        formatsToSupport: [
          Html5QrcodeSupportedFormats.QR_CODE
        ],
        rememberLastUsedCamera: false,
        aspectRatio: 1.0 // Square aspect ratio is optimal for QR scanning
      };

      // Always force back/environment-facing camera
      const cameraSpec = selectedCameraId || { facingMode: "environment" };

      await html5QrCode.start(
        cameraSpec,
        config,
        (decodedText) => {
          const now = Date.now();
          // Filter duplicate/accidental scans of the same barcode within 3 seconds
          if (decodedText === lastScannedRef.current.text && now - lastScannedRef.current.time < 3000) {
            return;
          }
          lastScannedRef.current = { text: decodedText, time: now };
          
          playBeep();
          onScanSuccess(decodedText);
        },
        (err) => {
          if (onScanError) {
            onScanError(err);
          }
        }
      );

      setIsScannerRunning(true);
    } catch (err: any) {
      console.error('Failed to start scanner:', err);
      setErrorMessage(`Failed to start scanner: ${err.message || err}`);
      setIsScannerRunning(false);
    }
  };

  const stopScanner = async () => {
    if (qrCodeInstanceRef.current) {
      try {
        if (qrCodeInstanceRef.current.isScanning) {
          await qrCodeInstanceRef.current.stop();
        }
      } catch (err) {
        console.error('Error stopping scanner:', err);
      } finally {
        qrCodeInstanceRef.current = null;
        setIsScannerRunning(false);
      }
    }
  };

  if (!active) return null;

  return (
    <div className="bg-slate-900 text-white rounded-2xl overflow-hidden shadow-xl border border-slate-800 relative">
      {/* Top bar */}
      <div className="px-4 py-3 bg-slate-950 flex items-center justify-between border-b border-slate-850">
        <div className="flex items-center gap-2">
          <Camera size={14} className="text-indigo-400 animate-pulse" />
          <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">Live Camera feed</span>
        </div>
        
        {cameras.length > 1 && (
          <div className="flex items-center gap-1.5">
            <RefreshCw size={11} className="text-slate-400" />
            <select
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="bg-slate-900 border border-slate-750 text-white text-[9px] font-bold rounded px-1.5 py-0.5 outline-none max-w-[150px] truncate"
            >
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.label || `Camera ${cameras.indexOf(cam) + 1}`}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Main scanner container */}
      <div className="relative aspect-video w-full bg-black flex items-center justify-center overflow-hidden min-h-[220px]">
        {/* The canvas target for html5-qrcode */}
        <div id={readerId} className="w-full h-full [&_video]:object-cover [&_video]:w-full [&_video]:h-full" />

        {/* Overlay laser target line & scope */}
        {isScannerRunning && (
          <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center z-10">
            {/* The scanning rectangle box border simulation (Square for QR Code) */}
            <div className="relative w-[65%] max-w-[220px] aspect-square border-2 border-indigo-500 rounded-xl flex items-center justify-center bg-indigo-500/5">
              {/* Corner brackets */}
              <div className="absolute -top-[2px] -left-[2px] w-4 h-4 border-t-4 border-l-4 border-indigo-400 rounded-tl-md" />
              <div className="absolute -top-[2px] -right-[2px] w-4 h-4 border-t-4 border-r-4 border-indigo-400 rounded-tr-md" />
              <div className="absolute -bottom-[2px] -left-[2px] w-4 h-4 border-b-4 border-l-4 border-indigo-400 rounded-bl-md" />
              <div className="absolute -bottom-[2px] -right-[2px] w-4 h-4 border-b-4 border-r-4 border-indigo-400 rounded-br-md" />

              {/* Scanning Laser Line */}
              <div className="w-full h-0.5 bg-indigo-400 shadow-[0_0_10px_2px_rgba(129,140,248,0.7)] animate-bounce" />
            </div>
            
            <p className="text-[9px] font-black uppercase tracking-widest text-indigo-300 mt-3 drop-shadow bg-slate-950/80 px-2 py-0.5 rounded">
              Center QR Code Inside Frame
            </p>
          </div>
        )}

        {/* Loading / Error States */}
        {!isScannerRunning && !errorMessage && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 text-slate-400 gap-2 z-20">
            <CameraOff size={24} className="animate-pulse text-indigo-400" />
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-300">Initializing Camera...</p>
          </div>
        )}

        {errorMessage && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/95 text-rose-400 p-6 text-center gap-3 z-20 overflow-y-auto">
            <AlertCircle size={28} className="text-rose-500 animate-pulse" />
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest">Camera Access Blocked</p>
              <p className="text-xs text-slate-400 max-w-xs mt-1">
                {errorMessage.includes("NotAllowedError") || errorMessage.includes("Permission denied") 
                  ? "Permission was denied by the browser or is restricted inside this preview frame." 
                  : errorMessage}
              </p>
            </div>
            
            <div className="border border-slate-800 bg-slate-900/60 p-3 rounded-xl text-left text-[11px] text-slate-300 max-w-xs space-y-2 mt-1">
              <p className="font-bold text-slate-200">How to fix this:</p>
              <ul className="list-disc pl-4 space-y-1 text-slate-400">
                <li>
                  <strong className="text-indigo-400">Recommended:</strong> Open the app in a new tab where camera permissions are fully supported.
                </li>
                <li>
                  Check your browser's address bar for a blocked camera icon and set it to <strong>Always Allow</strong>.
                </li>
              </ul>
            </div>

            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-widest rounded-lg transition-all shadow-sm flex items-center gap-2"
            >
              Open in New Tab
            </a>
          </div>
        )}
      </div>


    </div>
  );
}
