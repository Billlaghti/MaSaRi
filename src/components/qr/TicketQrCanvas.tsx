import React, { useEffect, useRef } from 'react';
import qrcode from '../../utils/qrcode';

interface TicketQrCanvasProps {
  payload: string;
  cellSize?: number;
  margin?: number;
}

export const TicketQrCanvas: React.FC<TicketQrCanvasProps> = ({
  payload,
  cellSize = 5,
  margin = 8,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !payload) return;

    let instance = null;
    for (let type = 2; type <= 10; type++) {
      try {
        const q = qrcode(type, 'M');
        q.addData(payload);
        q.make();
        instance = q;
        break;
      } catch {
        // try larger QR version
      }
    }
    if (!instance) {
      const q = qrcode(10, 'L');
      q.addData(payload);
      q.make();
      instance = q;
    }
    instance.renderToCanvas(canvas, cellSize, margin);
  }, [payload, cellSize, margin]);

  return <canvas ref={canvasRef} />;
};
