export type BarcodeFormat = 'code128' | 'ean13' | 'qrcode';

export type GenerateBarcodeResult = {
  variantId: string;
  barcode: string;
  barcodeImageUrl: string;
  storageKey: string;
};

export type BarcodeLabelData = {
  variantId: string;
  productName: string;
  variantTitle: string | null;
  sku: string | null;
  barcode: string;
  barcodeImageUrl: string;
  regularPrice: string | null;
  currency: string | null;
};
