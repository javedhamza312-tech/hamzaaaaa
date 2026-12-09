import React, { useEffect, useRef, useState } from 'react';
import { useBackToClose } from '../lib/useBackToClose';
import { Barcode, Camera, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  title?: string;
  onDetected: (barcode: string) => void;
  onClose: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  title = 'Scan Product Barcode',
  onDetected,
  onClose,
}) => {
  useBackToClose(onClose);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);

  const [manualCode, setManualCode] = useState('');
  const [cameraStatus, setCameraStatus] = useState<'initializing' | 'active' | 'unsupported' | 'denied'>(
    'initializing'
  );
  const [statusMessage, setStatusMessage] = useState('Starting camera & barcode detector...');

  useEffect(() => {
    let cancelled = false;
    const stopCamera = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };

    const startScanner = async () => {
      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorInstance;
        }
      ).BarcodeDetector;

      if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraStatus('unsupported');
          setStatusMessage(
            'Native camera BarcodeDetector is unavailable in this browser. Type or use a USB/Bluetooth barcode scanner below.'
          );
          setTimeout(() => manualInputRef.current?.focus(), 60);
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraStatus('active');
        setStatusMessage('Point camera at EAN/UPC/Code-128 or QR barcode');

        const detector = new DetectorCtor({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
        });

        const scanFrame = async () => {
          if (cancelled || !videoRef.current) return;
          if (videoRef.current.readyState >= 2) {
            try {
              const found = await detector.detect(videoRef.current);
              const raw = found.find((b) => b.rawValue && b.rawValue.trim())?.rawValue?.trim();
              if (raw) {
                stopCamera();
                onDetected(raw);
                return;
              }
            } catch {
              // ignore transient frame read errors
            }
          }
          rafRef.current = requestAnimationFrame(() => {
            void scanFrame();
          });
        };

        rafRef.current = requestAnimationFrame(() => {
          void scanFrame();
        });
      } catch {
        if (!cancelled) {
          setCameraStatus('denied');
          setStatusMessage(
            'Camera permission was declined or no camera found. Enter or scan barcode manually below.'
          );
          setTimeout(() => manualInputRef.current?.focus(), 60);
        }
      }
    };

    void startScanner();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [onDetected]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    onDetected(cleaned);
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-md w-full max-w-md overflow-hidden shadow-2xl">
        <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4" />
            <h3 className="text-sm font-bold">{title}</h3>
          </div>
          <button type="button" onClick={onClose} className="w-10 h-10 -me-2 flex items-center justify-center cursor-pointer" aria-label="Close scanner">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {cameraStatus === 'active' || cameraStatus === 'initializing' ? (
            <div className="relative bg-slate-900 rounded overflow-hidden aspect-video flex items-center justify-center">
              <video
                ref={videoRef}
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="pointer-events-none absolute inset-6 border-2 border-[#087C46]/80 rounded" />
            </div>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded p-4 text-center space-y-1">
              <Barcode className="w-8 h-8 text-[#087C46] mx-auto" />
              <div className="text-xs font-semibold text-slate-800">Manual / Hardware Scanner Mode</div>
            </div>
          )}

          <p className="text-xs text-slate-600">{statusMessage}</p>

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              ref={manualInputRef}
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Scan or type barcode (e.g. 8964001234567)"
              className="flex-1 border border-slate-300 rounded px-3 py-2 text-xs font-mono-num"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="px-3.5 py-2 bg-[#087C46] text-white rounded text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              Use Code
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
