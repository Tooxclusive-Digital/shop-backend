export type BarcodeFormat = 'code128' | 'ean13' | 'qrcode';

// 'a4_sheet': the original grid sheet — print on a regular office
// printer, then cut labels apart by hand (or onto blank adhesive A4
// sticker stock). 'thermal_40x30': one label per page sized to a
// 40x30mm direct-thermal roll (Zebra/TSC/Xprinter) — the common small-
// retail label size, fed straight to a thermal label printer.
export type LabelSheetLayout = 'a4_sheet' | 'thermal_40x30';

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
  /** The bars, as SVG markup drawn straight into the label. */
  barcodeSvg: string;
  regularPrice: string | null;
  currency: string | null;
};
