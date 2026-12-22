declare module 'qrcode' {
  export interface QRCodeBitMatrix {
    size: number;
    get(row: number, col: number): number;
  }
  export interface QRCode {
    modules: QRCodeBitMatrix;
  }
  export function create(
    text: string,
    options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' },
  ): QRCode;
  export function toDataURL(
    text: string,
    options?: {
      width?: number;
      margin?: number;
      errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
      color?: { dark: string; light: string };
    },
  ): Promise<string>;
}
