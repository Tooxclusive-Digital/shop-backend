import { BadRequestException } from '@nestjs/common';

/**
 * A shopper's pick for one bundle item. `quantity` is how many of the
 * bundle's units of that item are this variant: a bundle with a pillow ×2
 * can take one Grey and one White. Left out, a lone pick covers the item's
 * whole quantity (what every client sent before per-unit picks).
 */
export type BundleSelectionInput = {
  componentProductId: string;
  variantId: string;
  quantity?: number | null;
};

export type NormalisedBundleSelection = {
  componentProductId: string;
  variantId: string;
  quantity: number;
};

/**
 * Checks picks against the bundle's items and returns one entry per item
 * and variant, with how many of that variant each bundle unit takes.
 * Every item must be picked for exactly its quantity.
 */
export function normaliseBundleSelections(
  components: { componentProductId: string; quantity: number }[],
  selections: BundleSelectionInput[],
): NormalisedBundleSelection[] {
  if (!Array.isArray(selections) || !selections.length) {
    throw new BadRequestException('Choose the items in this bundle first');
  }

  const qtyByComponent = new Map(
    components.map((c) => [c.componentProductId, Number(c.quantity) || 1]),
  );
  const picksByComponent = new Map<string, BundleSelectionInput[]>();
  for (const sel of selections) {
    if (!sel?.componentProductId || !sel?.variantId) {
      throw new BadRequestException('Each pick needs an item and a variant');
    }
    if (!qtyByComponent.has(sel.componentProductId)) {
      throw new BadRequestException(
        'A pick is for an item that is not in this bundle',
      );
    }
    const list = picksByComponent.get(sel.componentProductId) ?? [];
    list.push(sel);
    picksByComponent.set(sel.componentProductId, list);
  }

  const out: NormalisedBundleSelection[] = [];
  for (const c of components) {
    const picks = picksByComponent.get(c.componentProductId) ?? [];
    if (!picks.length) {
      throw new BadRequestException(
        'Selections must cover every bundle component',
      );
    }
    const need = qtyByComponent.get(c.componentProductId)!;
    const byVariant = new Map<string, number>();
    for (const p of picks) {
      const raw =
        p.quantity == null && picks.length === 1 ? need : (p.quantity ?? 1);
      const qty = Number(raw);
      if (!Number.isInteger(qty) || qty < 1) {
        throw new BadRequestException(
          'Each pick needs a whole quantity of 1 or more',
        );
      }
      byVariant.set(p.variantId, (byVariant.get(p.variantId) ?? 0) + qty);
    }
    const total = [...byVariant.values()].reduce((a, b) => a + b, 0);
    if (total !== need) {
      throw new BadRequestException(
        `Pick ${need} for each item in this bundle (got ${total})`,
      );
    }
    for (const [variantId, quantity] of byVariant) {
      out.push({
        componentProductId: c.componentProductId,
        variantId,
        quantity,
      });
    }
  }
  return out;
}

/**
 * A checked pick: which bundle item (slotId, a bundle_components row) it
 * fills, the product picked for it (the item's own, or one of its choices),
 * the variant, and how many of it each bundle takes.
 */
export type BundlePick = {
  slotId: string;
  productId: string;
  variantId: string;
  quantity: number;
};

/** The same picks always give the same key, whatever order they came in. */
export function bundleSelectionKey(
  selections: {
    slotId?: string | null;
    componentProductId?: string | null;
    variantId: string;
    quantity?: number | null;
  }[],
): string {
  return selections
    .map(
      (s) =>
        `${s.slotId ?? s.componentProductId}:${s.variantId}:${Number(s.quantity ?? 1)}`,
    )
    .sort()
    .join('|');
}

/** Option names compared loosely: "Colour " and "color" are one option. */
export function normaliseOptionName(name: string | null | undefined): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^colour$/, 'color');
}

type LineWithPicks = {
  variantId?: string | null;
  quantity?: number | string | null;
  metadata?: unknown;
};

/** A line's bundle picks, when it is a bundle line that has them. */
export function bundleSelectionsOf(line: {
  metadata?: unknown;
}):
  | { variantId: string; quantity: number; componentProductId?: string }[]
  | null {
  const picks = (line.metadata as any)?.bundleSelections;
  if (!Array.isArray(picks) || !picks.length) return null;
  return picks
    .filter((p: any) => p?.variantId)
    .map((p: any) => ({
      variantId: String(p.variantId),
      quantity: Number(p.quantity ?? 1) || 1,
      componentProductId: p.componentProductId,
    }));
}

/**
 * The stock a set of order/cart lines moves: a bundle line moves the
 * variants picked for it (its own variant is a price-less placeholder with
 * no stock), any other line moves its own variant.
 */
export function stockLinesOf(
  lines: LineWithPicks[],
): { variantId: string; quantity: number }[] {
  const out: { variantId: string; quantity: number }[] = [];
  for (const line of lines) {
    const qty = Number(line.quantity ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const picks = bundleSelectionsOf(line);
    if (picks) {
      for (const p of picks) {
        out.push({ variantId: p.variantId, quantity: p.quantity * qty });
      }
      continue;
    }
    if (line.variantId) out.push({ variantId: line.variantId, quantity: qty });
  }
  return out;
}

/**
 * A bundle line's picks in words, for invoices, emails and packing:
 * "Luxe Sheet – Queen / White, Pillow – Grey ×2". Empty for other lines.
 */
export function describeBundlePicks(line: { metadata?: unknown }): string {
  const picks = (line.metadata as any)?.bundleSelections;
  if (!Array.isArray(picks) || !picks.length) return '';
  return picks
    .map((p: any) => {
      const name = String(p?.componentName ?? '').trim() || 'Item';
      const variant = String(p?.variantTitle ?? '').trim();
      const qty = Number(p?.quantity ?? 1);
      return `${name}${variant && !/^default/i.test(variant) ? ` – ${variant}` : ''}${qty > 1 ? ` ×${qty}` : ''}`;
    })
    .join(', ');
}

/**
 * Names for a choice between products, from the products' own names: the
 * words they share make the item's name, the words that differ name each
 * choice. "Archipelago Jasmine Jar Candle" and "Archipelago Soho Jar
 * Candle" give "Archipelago Jar Candle" with "Jasmine" and "Soho". Falls
 * back to the full names when that leaves a choice empty or two the same.
 */
export function choiceNames(names: string[]): {
  label: string;
  short: string[];
} {
  const words = names.map((n) => n.trim().split(/\s+/).filter(Boolean));
  const same = (i: number, pick: (w: string[]) => string | undefined) => {
    const first = pick(words[0])?.toLowerCase();
    return !!first && words.every((w) => pick(w)?.toLowerCase() === first);
  };
  const shortest = Math.min(...words.map((w) => w.length));
  let head = 0;
  while (head < shortest && same(head, (w) => w[head])) head++;
  let tail = 0;
  while (tail < shortest - head && same(tail, (w) => w[w.length - 1 - tail])) {
    tail++;
  }
  const short = words.map((w) => w.slice(head, w.length - tail).join(' '));
  const label = [
    ...words[0].slice(0, head),
    ...words[0].slice(words[0].length - tail),
  ].join(' ');
  const usable =
    names.length > 1 &&
    short.every(Boolean) &&
    new Set(short.map((s) => s.toLowerCase())).size === short.length;
  return {
    label: label || names[0] || 'Item',
    short: usable ? short : names.map((n) => n.trim()),
  };
}
