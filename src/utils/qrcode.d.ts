export interface QRCodeInstance {
  addData(data: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
  renderToCanvas(
    canvas: HTMLCanvasElement,
    cellSize?: number,
    margin?: number,
    darkColor?: string,
    lightColor?: string
  ): HTMLCanvasElement;
}

declare function qrcode(typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H'): QRCodeInstance;

export default qrcode;
export { qrcode };
