import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { useI18n } from '../../context/I18nContext';
import { parseTicketQrPayload } from '../../utils/qrPayload';
import { findTicketByCode } from '../../services/queueService';
import type { TicketCodeIndex } from '../../types/models';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (result: TicketCodeIndex) => void;
  onError: (message: string) => void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  onClose,
  onDetected,
  onError,
}) => {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    if (!open) return;

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const cleanup = () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };

    const startCamera = async () => {
      setInitializing(true);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        onError(t('noCameraFound'));
        onClose();
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          onError(t('cameraPermissionDenied'));
        } else {
          onError(t('noCameraFound'));
        }
        onClose();
        return;
      }

      if (!active) {
        cleanup();
        return;
      }

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setInitializing(false);

      const scanFrame = async () => {
        if (!active) return;
        const vid = videoRef.current;
        const canvas = canvasRef.current;
        if (vid && canvas && vid.readyState === vid.HAVE_ENOUGH_DATA) {
          canvas.width = vid.videoWidth;
          canvas.height = vid.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(img.data, img.width, img.height, {
              inversionAttempts: 'dontInvert',
            });
            if (decoded?.data) {
              const parsed = parseTicketQrPayload(decoded.data);
              if ('error' in parsed) {
                onError(t('invalidQrFormat'));
                onClose();
                return;
              }
              try {
                const found = await findTicketByCode(parsed.ticketId);
                if (!found) {
                  onError(t('ticketNotFound'));
                  onClose();
                  return;
                }
                cleanup();
                onDetected(found);
                return;
              } catch {
                onError(t('ticketNotFound'));
                onClose();
                return;
              }
            }
          }
        }
        rafId = requestAnimationFrame(scanFrame);
      };

      rafId = requestAnimationFrame(scanFrame);
    };

    startCamera();
    return cleanup;
  }, [open, onClose, onDetected, onError, t]);

  if (!open) return null;

  return (
    <div className="qr-scanner-overlay" role="dialog" aria-modal="true" aria-label={t('scanQrCode')}>
      <div className="qr-scanner-overlay__top">
        <span>{t('scanQrCode')}</span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <span className="material-symbols-rounded">close</span>
        </button>
      </div>
      <div className="qr-scanner-overlay__body">
        <video ref={videoRef} playsInline muted />
        <canvas ref={canvasRef} style={{ display: 'none' }} />
        <div className="qr-scanner-frame" />
      </div>
      <div className="qr-scanner-overlay__hint">
        {initializing ? t('refresh') : t('positionQrInFrame')}
      </div>
    </div>
  );
};
