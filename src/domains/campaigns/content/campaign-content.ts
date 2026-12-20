/**
 * What a campaign email is made of: a list of blocks, top to bottom, and a
 * few settings for the whole email. Stored as JSON in campaigns.content_json.
 *
 * Version 2 is the builder's format. Campaigns made before it hold only
 * images ({ blocks: [{ imageUrl, linkUrl, alt, width }] }); they are read
 * as version 2 here, so old drafts open in the builder and render the same
 * way as new ones.
 */

export type Align = 'left' | 'center' | 'right';
export type Padding = 'none' | 'small' | 'medium' | 'large';
/** Modern, Classic, or the storefront's own fonts. */
export type FontChoice = 'sans' | 'serif' | 'store';

export type LinkedImage = {
  src: string;
  alt: string;
  href: string;
};

type BlockBase = {
  id: string;
  padding?: Padding;
  /** Section background; empty means the email's content background. */
  background?: string;
};

export type ImageBlock = BlockBase &
  LinkedImage & {
    type: 'image';
    /** Edge to edge, with no side padding. */
    fullWidth: boolean;
  };

export type ImagesBlock = BlockBase & {
  type: 'images';
  images: LinkedImage[];
  columns: 2 | 3;
};

export type TextBlock = BlockBase & {
  type: 'text';
  /** Rich text from the editor; cleaned before rendering. */
  html: string;
  align: Align;
};

export type ButtonBlock = BlockBase & {
  type: 'button';
  label: string;
  href: string;
  align: Align;
  color: string;
  textColor: string;
  rounded: boolean;
  fullWidth: boolean;
};

/** Under a product: a filled button, or a small caps link ("SHOP NOW"). */
export type ProductButtonStyle = 'button' | 'link';
export const PRODUCT_BUTTON_STYLES: ProductButtonStyle[] = ['button', 'link'];

export type ProductBlock = BlockBase & {
  type: 'product';
  productId: string;
  showPrice: boolean;
  buttonLabel: string;
  buttonStyle: ProductButtonStyle;
  /** The button's fill, or the link's colour. '' = the email's button
   * colour for a button, its text colour for a link. */
  buttonColor: string;
  /** The button's text. '' = dark or white, whichever reads on the fill. */
  buttonTextColor: string;
};

export type ProductsBlock = BlockBase & {
  type: 'products';
  productIds: string[];
  columns: 2 | 3;
  /**
   * Each photo centred in the same square, so the names line up under
   * photos of different shapes. Set by mail built in code (the cart
   * reminder); the builder doesn't offer it.
   */
  evenImages?: boolean;
  showPrice: boolean;
  buttonLabel: string;
  buttonStyle: ProductButtonStyle;
  /** The button's fill, or the link's colour. '' = the email's button
   * colour for a button, its text colour for a link. */
  buttonColor: string;
  /** The button's text. '' = dark or white, whichever reads on the fill. */
  buttonTextColor: string;
};

export type ImageTextBlock = BlockBase & {
  type: 'imageText';
  image: LinkedImage;
  html: string;
  imageSide: 'left' | 'right';
  buttonLabel: string;
  buttonHref: string;
};

export type VideoBlock = BlockBase & {
  type: 'video';
  videoUrl: string;
  /** The still with a play button drawn on, made when the block is saved. */
  still: string;
  alt: string;
};

export type DividerBlock = BlockBase & {
  type: 'divider';
  color: string;
  thickness: number;
};

export type SpacerBlock = BlockBase & {
  type: 'spacer';
  height: number;
};

export type SocialBlock = BlockBase & {
  type: 'social';
  align: Align;
};

export type CampaignBlock =
  | ImageBlock
  | ImagesBlock
  | TextBlock
  | ButtonBlock
  | ProductBlock
  | ProductsBlock
  | ImageTextBlock
  | VideoBlock
  | DividerBlock
  | SpacerBlock
  | SocialBlock;

export type CampaignSettings = {
  /** Behind the email. */
  background: string;
  /** Behind the blocks. */
  contentBackground: string;
  textColor: string;
  linkColor: string;
  buttonColor: string;
  /** Behind the footer: social icons, address, unsubscribe. */
  footerBackground: string;
  font: FontChoice;
};

export type CampaignContent = {
  version: 2;
  settings: CampaignSettings;
  blocks: CampaignBlock[];
};

export const MAX_BLOCKS = 80;
export const MAX_GRID_PRODUCTS = 6;
const MAX_TEXT_HTML = 20_000;

// ── Reading ──────────────────────────────────────────────────

const str = (v: unknown, max = 2_000): string =>
  typeof v === 'string' ? v.slice(0, max) : '';

const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === 'boolean' ? v : fallback;

const oneOf = <T extends string>(v: unknown, options: T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export const colour = (v: unknown, fallback: string): string =>
  typeof v === 'string' && HEX.test(v.trim()) ? v.trim() : fallback;

const int = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const PADDINGS: Padding[] = ['none', 'small', 'medium', 'large'];
const ALIGNS: Align[] = ['left', 'center', 'right'];

function linkedImage(v: any): LinkedImage {
  return {
    src: str(v?.src),
    alt: str(v?.alt, 300),
    href: str(v?.href),
  };
}

function base(v: any, i: number): BlockBase {
  const out: BlockBase = { id: str(v?.id, 64) || `b${i}` };
  if (PADDINGS.includes(v?.padding)) out.padding = v.padding;
  const bg = colour(v?.background, '');
  if (bg) out.background = bg;
  return out;
}

function readBlock(v: any, i: number): CampaignBlock | null {
  const b = base(v, i);
  switch (v?.type) {
    case 'image':
      return {
        ...b,
        type: 'image',
        ...linkedImage(v),
        fullWidth: bool(v.fullWidth, true),
      };
    case 'images': {
      const images = (Array.isArray(v.images) ? v.images : [])
        .slice(0, 3)
        .map(linkedImage);
      return {
        ...b,
        type: 'images',
        images,
        columns: v.columns === 3 || images.length === 3 ? 3 : 2,
      };
    }
    case 'text':
      return {
        ...b,
        type: 'text',
        html: str(v.html, MAX_TEXT_HTML),
        align: oneOf(v.align, ALIGNS, 'left'),
      };
    case 'button':
      return {
        ...b,
        type: 'button',
        label: str(v.label, 120),
        href: str(v.href),
        align: oneOf(v.align, ALIGNS, 'center'),
        color: colour(v.color, ''),
        textColor: colour(v.textColor, '#ffffff'),
        rounded: bool(v.rounded, true),
        fullWidth: bool(v.fullWidth, false),
      };
    case 'product':
      return {
        ...b,
        type: 'product',
        productId: str(v.productId, 64),
        showPrice: bool(v.showPrice, true),
        buttonLabel: str(v.buttonLabel, 60),
        buttonStyle: oneOf(v.buttonStyle, PRODUCT_BUTTON_STYLES, 'button'),
        buttonColor: colour(v.buttonColor, ''),
        buttonTextColor: colour(v.buttonTextColor, ''),
      };
    case 'products':
      return {
        ...b,
        type: 'products',
        productIds: (Array.isArray(v.productIds) ? v.productIds : [])
          .map((id: unknown) => str(id, 64))
          .filter(Boolean)
          .slice(0, MAX_GRID_PRODUCTS),
        columns: v.columns === 3 ? 3 : 2,
        showPrice: bool(v.showPrice, true),
        buttonLabel: str(v.buttonLabel, 60),
        buttonStyle: oneOf(v.buttonStyle, PRODUCT_BUTTON_STYLES, 'button'),
        buttonColor: colour(v.buttonColor, ''),
        buttonTextColor: colour(v.buttonTextColor, ''),
      };
    case 'imageText':
      return {
        ...b,
        type: 'imageText',
        image: linkedImage(v.image),
        html: str(v.html, MAX_TEXT_HTML),
        imageSide: v.imageSide === 'right' ? 'right' : 'left',
        buttonLabel: str(v.buttonLabel, 120),
        buttonHref: str(v.buttonHref),
      };
    case 'video':
      return {
        ...b,
        type: 'video',
        videoUrl: str(v.videoUrl),
        still: str(v.still),
        alt: str(v.alt, 300),
      };
    case 'divider':
      return {
        ...b,
        type: 'divider',
        color: colour(v.color, '#e5e5e5'),
        thickness: int(v.thickness, 1, 8, 1),
      };
    case 'spacer':
      return { ...b, type: 'spacer', height: int(v.height, 4, 160, 24) };
    case 'social':
      return { ...b, type: 'social', align: oneOf(v.align, ALIGNS, 'center') };
    default:
      return null;
  }
}

/** The image-only format from before the builder. */
function readLegacyBlocks(blocks: any[]): CampaignBlock[] {
  const out: CampaignBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const image: LinkedImage = {
      src: str(b?.imageUrl),
      alt: str(b?.alt, 300),
      href: str(b?.linkUrl),
    };
    const id = str(b?.id, 64) || `b${i}`;
    if (b?.width !== 'half') {
      out.push({
        id,
        type: 'image',
        ...image,
        fullWidth: true,
        padding: 'none',
      });
      continue;
    }
    // Two halves in a row share a line, as the old renderer drew them.
    const next = blocks[i + 1];
    const images = [image];
    if (next?.width === 'half') {
      images.push({
        src: str(next.imageUrl),
        alt: str(next.alt, 300),
        href: str(next.linkUrl),
      });
      i++;
    }
    out.push({ id, type: 'images', images, columns: 2, padding: 'none' });
  }
  return out;
}

export function defaultSettings(brandColor?: string | null): CampaignSettings {
  const brand = colour(brandColor, '#111111');
  return {
    background: '#ffffff',
    contentBackground: '#ffffff',
    textColor: '#111111',
    linkColor: brand,
    buttonColor: brand,
    footerBackground: '#ffffff',
    font: 'sans',
  };
}

/**
 * Any stored content, old or new, as version 2. Never throws: what it
 * can't read is left out, so one bad block can't stop a send.
 */
export function readCampaignContent(
  raw: unknown,
  brandColor?: string | null,
): CampaignContent {
  let parsed: any = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }

  const defaults = defaultSettings(brandColor);
  const blocks: any[] = Array.isArray(parsed?.blocks)
    ? parsed.blocks.slice(0, MAX_BLOCKS)
    : [];

  if (parsed?.version !== 2) {
    return { version: 2, settings: defaults, blocks: readLegacyBlocks(blocks) };
  }

  const s = parsed.settings ?? {};
  const contentBackground = colour(
    s.contentBackground,
    defaults.contentBackground,
  );
  return {
    version: 2,
    settings: {
      background: colour(s.background, defaults.background),
      contentBackground,
      textColor: colour(s.textColor, defaults.textColor),
      linkColor: colour(s.linkColor, defaults.linkColor),
      buttonColor: colour(s.buttonColor, defaults.buttonColor),
      // Campaigns saved before there was a choice: the footer matches the
      // email rather than the old fixed black.
      footerBackground: colour(s.footerBackground, contentBackground),
      font: s.font === 'serif' || s.font === 'store' ? s.font : 'sans',
    },
    blocks: blocks
      .map((b, i) => readBlock(b, i))
      .filter((b): b is CampaignBlock => b !== null),
  };
}

/** Products the content shows, for loading before rendering. */
export function productIdsIn(content: CampaignContent): string[] {
  const ids = new Set<string>();
  for (const b of content.blocks) {
    if (b.type === 'product' && b.productId) ids.add(b.productId);
    if (b.type === 'products') b.productIds.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** Whether there is anything to send. */
export function hasContent(content: CampaignContent): boolean {
  return content.blocks.some(
    (b) => b.type !== 'spacer' && b.type !== 'divider',
  );
}
