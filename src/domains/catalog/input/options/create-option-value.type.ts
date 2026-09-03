export type CreateOptionValueInput = {
  value: string; // e.g. "S", "M", "Red"
  position?: number;
  /** Palette colour backing this value. Colour options only. */
  productColorId?: string | null;
};
