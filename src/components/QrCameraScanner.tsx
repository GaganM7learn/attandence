import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff, ImageUp, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import { extractQrTokenFromInput } from '../../shared/validation';

interface QrCameraScannerProps {
  onTokenDetected: (token: string) => void;
  disabled?: boolean;
}

interface CameraOption {
  id: string;
  label: string;
}

export function QrCameraScanner({ onTokenDetected, disabled = false }: QrCameraScannerProps) {
  const uniqueId = useId().replace(/:/g, '');
  const readerElementId = `nxgen-qr-reader-${uniqueId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScanRef = useRef<{ token: string; at: number } | null>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [manualInput, setManualInput] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const stopCamera = useCallback(async () => {
    const scanner = scannerRef.current;
    if (!scanner) {
      setIsScanning(false);
      return;
    }
    try {
      if (scanner.isScanning) {
        await scanner.stop();
      }
      scanner.clear();
    } catch {
      // Ignore cleanup race errors
    } finally {
      scannerRef.current = null;
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  const handleDecodedText = useCallback(
    (decodedText: string) => {
      const token = extractQrTokenFromInput(decodedText);
      if (!token) {
        setCameraError('Scanned QR code is not a valid NxGen verification link.');
        return;
      }

      const now = Date.now();
      if (
        lastScanRef.current &&
        lastScanRef.current.token === token &&
        now - lastScanRef.current.at < 2500
      ) {
        return;
      }
      lastScanRef.current = { token, at: now };
      setCameraError(null);
      onTokenDetected(token);
    },
    [onTokenDetected]
  );

  const startCamera = useCallback(
    async (explicitCameraId?: string) => {
      if (disabled || isStarting) return;
      setCameraError(null);
      setIsStarting(true);

      try {
        await stopCamera();

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'Camera access is unavailable in this browser context. Ensure you are on HTTPS or use manual QR token entry below.'
          );
          setIsStarting(false);
          return;
        }

        const available = await Html5Qrcode.getCameras();
        if (!available || available.length === 0) {
          setCameraError('No camera device found on this device. Use manual token entry or image upload.');
          setIsStarting(false);
          return;
        }

        const mapped = available.map((c, i) => ({
          id: c.id,
          label: c.label || `Camera ${i + 1}`,
        }));
        setCameras(mapped);

        // Prefer rear environment camera on mobile phones
        const preferred =
          explicitCameraId ||
          selectedCameraId ||
          mapped.find((c) => /back|rear|environment/i.test(c.label))?.id ||
          mapped[mapped.length - 1].id;

        setSelectedCameraId(preferred);

        const scanner = new Html5Qrcode(readerElementId, { verbose: false });
        scannerRef.current = scanner;

        await scanner.start(
          preferred ? { deviceId: { exact: preferred } } : { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const size = Math.max(170, Math.min(270, Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.72)));
              return { width: size, height: size };
            },
            aspectRatio: 1,
          },
          (decoded) => handleDecodedText(decoded),
          () => {
            // Ignore frame-by-frame miss errors while aiming
          }
        );

        setIsScanning(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/NotAllowedError|Permission/i.test(msg)) {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser site settings, then click Start Camera again.'
          );
        } else if (/NotFoundError|Requested device not found/i.test(msg)) {
          setCameraError('Selected camera was not found. Switch camera or use manual entry below.');
        } else {
          setCameraError(`Unable to start camera scanner: ${msg}`);
        }
        await stopCamera();
      } finally {
        setIsStarting(false);
      }
    },
    [disabled, handleDecodedText, isStarting, readerElementId, selectedCameraId, stopCamera]
  );

  const handleImageFileScan = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setCameraError(null);
    try {
      await stopCamera();
      const fileScanner = new Html5Qrcode(readerElementId, { verbose: false });
      const result = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      handleDecodedText(result);
    } catch {
      setCameraError('Could not detect a valid NxGen QR code in the selected image.');
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const token = extractQrTokenFromInput(manualInput);
    if (!token) {
      setManualError('Paste a valid NxGen verification URL or QR token.');
      return;
    }
    setManualError(null);
    onTokenDetected(token);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!isScanning ? (
            <button
              type="button"
              disabled={disabled || isStarting}
              onClick={() => void startCamera()}
              className="nx-glow-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
            >
              {isStarting ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
              {isStarting ? 'Starting Camera...' : 'Start QR Camera'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void stopCamera()}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-200 transition hover:bg-rose-500/25"
            >
              <CameraOff className="h-4 w-4" />
              Stop Camera
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-[#111820] px-3.5 py-2.5 text-sm font-medium text-[#f0fdf4] transition hover:border-emerald-400/60 hover:bg-emerald-500/10"
          >
            <ImageUp className="h-4 w-4 text-emerald-400" />
            Scan QR Image
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleImageFileScan(e)}
          />
        </div>

        {cameras.length > 1 && (
          <select
            aria-label="Select camera"
            value={selectedCameraId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedCameraId(nextId);
              if (isScanning) {
                void startCamera(nextId);
              }
            }}
            className="rounded-xl border border-emerald-500/30 bg-[#111820] px-3 py-2 text-xs text-[#f0fdf4] focus:border-emerald-400 focus:outline-none"
          >
            {cameras.map((cam) => (
              <option key={cam.id} value={cam.id}>
                {cam.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Camera Viewport Container */}
      <div className="relative overflow-hidden rounded-xl border border-emerald-500/25 bg-[#0d1117]">
        <div id={readerElementId} className={isScanning ? 'min-h-[260px] w-full' : 'hidden'} />
        {!isScanning && (
          <div className="flex min-h-[160px] flex-col items-center justify-center px-4 py-6 text-center">
            <Camera className="mb-2 h-8 w-8 text-emerald-400/65" />
            <p className="text-sm font-medium text-[#f0fdf4]">Camera Scanner Ready</p>
            <p className="mt-1 max-w-xs text-xs text-[#94a3b8]">
              Tap &ldquo;Start QR Camera&rdquo; to scan a student&apos;s pass on mobile or desktop.
            </p>
          </div>
        )}
      </div>

      {cameraError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>{cameraError}</span>
        </div>
      )}

      {/* Manual QR Token Fallback */}
      <form onSubmit={handleManualSubmit} className="space-y-2 border-t border-emerald-500/15 pt-3">
        <label htmlFor="manual-qr-input" className="block text-xs font-medium text-[#94a3b8]">
          Manual QR Token or Verification URL Fallback
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <KeyRound className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-emerald-400/70" />
            <input
              id="manual-qr-input"
              type="text"
              value={manualInput}
              onChange={(e) => {
                setManualInput(e.target.value);
                if (manualError) setManualError(null);
              }}
              placeholder="Paste full /verify/... URL or QR token"
              className="w-full rounded-xl border border-emerald-500/25 bg-[#111820] py-2.5 pr-3 pl-9 text-sm text-[#f0fdf4] placeholder-[#94a3b8]/60 focus:border-emerald-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={disabled}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
          >
            Verify Token
          </button>
        </div>
        {manualError && <p className="text-xs text-rose-400">{manualError}</p>}
      </form>
    </div>
  );
}
