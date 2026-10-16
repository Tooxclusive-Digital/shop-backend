/** "Sofa — Grey, 3-seater", or the product alone for a default variant. */
export function lineName(productName: string | null, title: string | null) {
  const product = productName?.trim() || 'Product';
  const variant = title?.trim();
  if (!variant || variant === product || /^default( title)?$/i.test(variant)) {
    return product;
  }
  return `${product} — ${variant}`;
}
