// CommonJS module (export =); the backend has no esModuleInterop.
import mjml2html = require('mjml');
import {
  colour,
  type CampaignBlock,
  type CampaignContent,
  type CampaignSettings,
  type ProductButtonStyle,
  type LinkedImage,
  type Padding,
} from '../content/campaign-content';
import { campaignLink, type LinkContext } from './campaign-links';
import { cleanCampaignText, escapeHtml } from './campaign-text';
import { emailFonts, googleFontHref, type StoreFonts } from './campaign-fonts';

/**
 * A campaign as email HTML. Blocks become MJML, and MJML writes the
 * tables Outlook and Gmail need and stacks columns on phones.
 *
 * The builder's Preview, test sends and real sends all come through here,
 * so what the merchant previews is what goes out. The unsubscribe link is
 * left as {{unsubscribeUrl}} for the send step to fill in per recipient.
 */

export type ProductCard = {
  id: string;
  name: string;
  url: string;
  image: string | null;
  /** As the storefront shows it, e.g. "₦145,000" or "₦20,000 – ₦45,000". */
  price: string;
};

export type SenderBranding = {
  fromName: string;
  logoUrl: string | null;
  brandColor: string | null;
  companyAddress: string | null;
  footerTagline: string | null;
  socialLinks: Partial<Record<SocialNetwork, string>>;
};

export type RenderContext = {
  subject?: string | null;
  previewText?: string | null;
  sender: SenderBranding;
  products: Map<string, ProductCard>;
  links: LinkContext;
  /** The storefront's fonts, for emails set to use them. */
  storeFonts?: StoreFonts | null;
  /**
   * For mail built like a campaign that isn't one (a cart reminder): why
   * the person is getting it, in place of the unsubscribe line.
   */
  footerNote?: string | null;
};

type SocialNetwork = 'twitter' | 'facebook' | 'instagram' | 'youtube';

const SOCIAL_ORDER: SocialNetwork[] = [
  'twitter',
  'facebook',
  'instagram',
  'youtube',
];

const SOCIAL_ICONS: Record<SocialNetwork, string> = {
  twitter:
    'https://cdn.salescenta.com/companies/019bbc22-ee74-7bfa-a6af-0a801a3d2e24/stores/019bbc3e-20be-7f38-85ed-c6867a6c0cfc/media/files/tmp/019ed187-04c4-7766-8527-64f736b21d4a-twitter.png',
  facebook:
    'https://cdn.salescenta.com/companies/019bbc22-ee74-7bfa-a6af-0a801a3d2e24/stores/019bbc3e-20be-7f38-85ed-c6867a6c0cfc/media/files/tmp/019ed186-2d61-7c32-bf6f-83c759dd1798-facebook.png',
  instagram:
    'https://cdn.salescenta.com/companies/019bbc22-ee74-7bfa-a6af-0a801a3d2e24/stores/019bbc3e-20be-7f38-85ed-c6867a6c0cfc/media/files/tmp/019ed186-bd42-7061-a6c0-b13dcf232a45-instagram.png',
  youtube:
    'https://cdn.salescenta.com/companies/019bbc22-ee74-7bfa-a6af-0a801a3d2e24/stores/019bbc3e-20be-7f38-85ed-c6867a6c0cfc/media/files/tmp/019ed186-768d-7ede-84f3-192c80b21ed7-youtube.png',
};

/** Space above and below a block. Its sides are set by the block's kind. */
const SPACE: Record<Padding, number> = {
  none: 0,
  small: 8,
  medium: 16,
  large: 32,
};

const DEFAULT_PADDING: Record<CampaignBlock['type'], Padding> = {
  image: 'none',
  images: 'none',
  text: 'medium',
  button: 'medium',
  product: 'medium',
  products: 'medium',
  imageText: 'medium',
  video: 'none',
  divider: 'small',
  spacer: 'none',
  social: 'medium',
};

const a = escapeHtml;

/**
 * Invisible characters after the preview text. Without them an inbox runs
 * on from the preview into the next text it finds in the email.
 */
const PREVIEW_FILLER = '\u034F\u200C\u00A0'.repeat(80);

/** #rgb or #rrggbb as [r, g, b], 0-255. */
function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** Whether dark text reads better than white on this colour. */
export function isLightColour(hex: string): boolean {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179;
}

/** The colour moved `amount` (0-1) of the way to black or white. */
function towards(hex: string, to: 'black' | 'white', amount: number): string {
  const end = to === 'black' ? 0 : 255;
  return `#${rgb(hex)
    .map((v) =>
      Math.round(v + (end - v) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** Behind the white social icons: dark on a light colour, a step lighter
 * than a dark one. */
function iconBackground(bg: string): string {
  return isLightColour(bg) ? '#333333' : towards(bg, 'white', 0.2);
}

/**
 * Side inset by kind: edge-to-edge images and videos touch the sides;
 * grids leave 16px because their columns add 8px of gutter each.
 */
function sideInset(block: CampaignBlock): number {
  switch (block.type) {
    case 'image':
      return block.fullWidth ? 0 : 24;
    case 'images':
      return (block.padding ?? 'none') === 'none' ? 0 : 20;
    case 'video':
      return 0;
    case 'products':
    case 'imageText':
      return 16;
    default:
      return 24;
  }
}

function section(
  block: CampaignBlock,
  settings: CampaignSettings,
  inner: string,
  extra = '',
  /** Top and bottom, for a block drawn as several rows. */
  rowSpace?: [number, number],
): string {
  const bg = block.background || settings.contentBackground;
  const space = SPACE[block.padding ?? DEFAULT_PADDING[block.type]];
  const [top, bottom] = rowSpace ?? [space, space];
  const padding = `${top}px ${sideInset(block)}px ${bottom}px`;
  return `<mj-section background-color="${a(bg)}" padding="${padding}"${extra}>${inner}</mj-section>`;
}

function image(img: LinkedImage, links: LinkContext, attrs = ''): string {
  const href = campaignLink(img.href, links);
  return `<mj-image src="${a(img.src)}" alt="${a(img.alt)}"${href ? ` href="${a(href)}"` : ''}${attrs} />`;
}

function productColumn(
  product: ProductCard,
  opts: {
    showPrice: boolean;
    buttonLabel: string;
    buttonStyle: ProductButtonStyle;
    buttonColor: string;
    /** '' = dark or white, whichever reads on the button. */
    buttonTextColor: string;
    textColor: string;
    linkColor: string;
    links: LinkContext;
    imageWidth?: string;
    /** Centre the photo in a square this many pixels high (evenImages). */
    frame?: number;
    columnPadding: string;
  },
): string {
  const url = campaignLink(product.url, opts.links);
  const parts: string[] = [];
  if (product.image && opts.frame) {
    const f = opts.frame;
    const link = url
      ? `<a href="${a(url)}" target="_blank" style="text-decoration:none;">`
      : '';
    parts.push(
      `<mj-text align="center" padding="0 0 12px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr><td class="sc-frame" align="center" valign="middle" height="${f}" style="height:${f}px;text-align:center;vertical-align:middle;font-size:0;line-height:0;">${link}<img src="${a(product.image)}" alt="${a(product.name)}" width="${f}" style="display:inline-block;width:auto;height:auto;max-width:100%;max-height:${f}px;border:0;" />${link ? '</a>' : ''}</td></tr></table></mj-text>`,
    );
  } else if (product.image) {
    parts.push(
      image(
        { src: product.image, alt: product.name, href: product.url },
        opts.links,
        `${opts.imageWidth ? ` width="${opts.imageWidth}"` : ''} padding="0 0 12px 0"`,
      ),
    );
  }
  parts.push(
    `<mj-text align="center" font-size="15px" line-height="1.4" font-weight="600" padding="0 0 4px 0"><a href="${a(url)}" target="_blank" style="color:${opts.textColor};text-decoration:none;">${a(product.name)}</a></mj-text>`,
  );
  if (opts.showPrice && product.price) {
    parts.push(
      `<mj-text align="center" font-size="14px" line-height="1.4" color="#555555" padding="0 0 12px 0">${a(product.price)}</mj-text>`,
    );
  }
  if (opts.buttonLabel && opts.buttonStyle === 'link') {
    // Capitals written out, not text-transform, which some clients drop.
    parts.push(
      `<mj-text align="center" font-size="12px" line-height="1.4" font-weight="600" letter-spacing="0.14em" padding="4px 0 0 0"><a href="${a(url)}" target="_blank" style="color:${a(opts.linkColor)};text-decoration:underline;text-underline-offset:4px;">${a(opts.buttonLabel.toUpperCase())}</a></mj-text>`,
    );
  } else if (opts.buttonLabel) {
    const label =
      opts.buttonTextColor ||
      (isLightColour(opts.buttonColor) ? '#1a1a1a' : '#ffffff');
    parts.push(
      `<mj-button href="${a(url)}" background-color="${a(opts.buttonColor)}" color="${a(label)}" border-radius="6px" font-size="14px" font-weight="600" inner-padding="10px 20px" padding="4px 0 0 0">${a(opts.buttonLabel)}</mj-button>`,
    );
  }
  return `<mj-column padding="${opts.columnPadding}" vertical-align="top">${parts.join('')}</mj-column>`;
}

function emptyColumn(padding: string): string {
  return `<mj-column padding="${padding}"><mj-spacer height="1px" /></mj-column>`;
}

function renderBlock(
  block: CampaignBlock,
  settings: CampaignSettings,
  ctx: RenderContext,
): string {
  const { links } = ctx;
  const buttonColor = (b?: string) => b || settings.buttonColor;

  switch (block.type) {
    case 'image': {
      if (!block.src) return '';
      return section(
        block,
        settings,
        `<mj-column>${image(block, links, ' padding="0px"')}</mj-column>`,
      );
    }

    case 'images': {
      const images = block.images.filter((i) => i.src);
      if (!images.length) return '';
      const gap = (block.padding ?? 'none') === 'none' ? '0px' : '0 4px';
      const columns = images.map(
        (img) =>
          `<mj-column padding="${gap}">${image(img, links, ' padding="0px"')}</mj-column>`,
      );
      while (columns.length < block.columns) columns.push(emptyColumn(gap));
      // A group keeps the row side by side on phones, as a photo strip.
      return section(
        block,
        settings,
        `<mj-group>${columns.join('')}</mj-group>`,
      );
    }

    case 'text': {
      const html = cleanCampaignText(block.html, {
        ...links,
        linkColor: settings.linkColor,
      });
      if (!html) return '';
      return section(
        block,
        settings,
        `<mj-column><mj-text css-class="sc-text" align="${block.align}" padding="0px">${html}</mj-text></mj-column>`,
      );
    }

    case 'button': {
      if (!block.label) return '';
      const href = campaignLink(block.href, links);
      return section(
        block,
        settings,
        `<mj-column><mj-button${href ? ` href="${a(href)}"` : ''} align="${block.align}" background-color="${a(buttonColor(block.color))}" color="${a(block.textColor)}" border-radius="${block.rounded ? '6px' : '0px'}"${block.fullWidth ? ' width="100%"' : ''} font-size="15px" font-weight="600" inner-padding="14px 28px" padding="0px">${a(block.label)}</mj-button></mj-column>`,
      );
    }

    case 'product': {
      const product = ctx.products.get(block.productId);
      if (!product) return '';
      return section(
        block,
        settings,
        productColumn(product, {
          showPrice: block.showPrice,
          buttonLabel: block.buttonLabel,
          buttonStyle: block.buttonStyle,
          buttonColor: block.buttonColor || settings.buttonColor,
          buttonTextColor: block.buttonTextColor,
          textColor: settings.textColor,
          // The product name's colour, which reads on the block: the
          // email's link colour can be the (light) brand colour.
          linkColor: block.buttonColor || settings.textColor,
          links,
          imageWidth: '400px',
          columnPadding: '0px',
        }),
      );
    }

    case 'products': {
      const products = block.productIds
        .map((id) => ctx.products.get(id))
        .filter((p): p is ProductCard => !!p);
      if (!products.length) return '';
      const rows: string[] = [];
      const space = SPACE[block.padding ?? DEFAULT_PADDING.products];
      for (let i = 0; i < products.length; i += block.columns) {
        const first = i === 0;
        const last = i + block.columns >= products.length;
        const columns = products.slice(i, i + block.columns).map((p) =>
          productColumn(p, {
            showPrice: block.showPrice,
            buttonLabel: block.buttonLabel,
            buttonStyle: block.buttonStyle,
            buttonColor: block.buttonColor || settings.buttonColor,
            buttonTextColor: block.buttonTextColor,
            textColor: settings.textColor,
            // The product name's colour, which reads on the block: the
            // email's link colour can be the (light) brand colour.
            linkColor: block.buttonColor || settings.textColor,
            links,
            // As wide as a column: 600 less the sides, less the gutters.
            frame: block.evenImages
              ? block.columns === 3
                ? 168
                : 260
              : undefined,
            columnPadding: last ? '0 8px' : '0 8px 20px 8px',
          }),
        );
        while (columns.length < block.columns) {
          columns.push(emptyColumn('0 8px'));
        }
        // Two across stay two across on phones; three stack.
        const inner =
          block.columns === 2
            ? `<mj-group>${columns.join('')}</mj-group>`
            : columns.join('');
        rows.push(
          section(block, settings, inner, '', [
            first ? space : 0,
            last ? space : 0,
          ]),
        );
      }
      return rows.join('');
    }

    case 'imageText': {
      const html = cleanCampaignText(block.html, {
        ...links,
        linkColor: settings.linkColor,
      });
      if (!block.image.src && !html) return '';
      const imageColumn = block.image.src
        ? `<mj-column vertical-align="middle" direction="ltr" padding="0 8px">${image(block.image, links, ' padding="0px"')}</mj-column>`
        : '';
      const buttonHref = campaignLink(block.buttonHref, links);
      const button =
        block.buttonLabel && buttonHref
          ? `<mj-button href="${a(buttonHref)}" align="left" background-color="${a(settings.buttonColor)}" color="#ffffff" border-radius="6px" font-size="15px" font-weight="600" inner-padding="12px 24px" padding="12px 0 0 0">${a(block.buttonLabel)}</mj-button>`
          : '';
      const textColumn = `<mj-column vertical-align="middle" direction="ltr" padding="0 8px"><mj-text css-class="sc-text" padding="12px 0 0 0">${html}</mj-text>${button}</mj-column>`;
      // Image first in the source, so it sits above the text on phones;
      // right-to-left puts it on the right on wider screens.
      return section(
        block,
        settings,
        imageColumn + textColumn,
        block.imageSide === 'right' ? ' direction="rtl"' : '',
      );
    }

    case 'video': {
      if (!block.still) return '';
      return section(
        block,
        settings,
        `<mj-column>${image({ src: block.still, alt: block.alt, href: block.videoUrl }, links, ' padding="0px"')}</mj-column>`,
      );
    }

    case 'divider':
      return section(
        block,
        settings,
        `<mj-column><mj-divider border-color="${a(block.color)}" border-width="${block.thickness}px" padding="0px" /></mj-column>`,
      );

    case 'spacer':
      return section(
        block,
        settings,
        `<mj-column><mj-spacer height="${block.height}px" /></mj-column>`,
      );

    case 'social': {
      const social = renderSocial(
        ctx.sender,
        block.align,
        '0px',
        iconBackground(block.background || settings.contentBackground),
      );
      if (!social) return '';
      return section(block, settings, `<mj-column>${social}</mj-column>`);
    }
  }
}

function renderSocial(
  sender: SenderBranding,
  align: string,
  padding: string,
  iconBg = '#333333',
): string {
  const elements = SOCIAL_ORDER.filter((n) => sender.socialLinks[n]).map(
    (n) =>
      `<mj-social-element href="${a(sender.socialLinks[n]!)}" src="${SOCIAL_ICONS[n]}" alt="${n}" background-color="${iconBg}" border-radius="14px"></mj-social-element>`,
  );
  if (!elements.length) return '';
  return `<mj-social align="${align}" mode="horizontal" icon-size="28px" icon-padding="0px" inner-padding="6px" padding="${padding}">${elements.join('')}</mj-social>`;
}

function renderHeader(sender: SenderBranding): string {
  const bg = colour(sender.brandColor, '#000000');
  const logo = sender.logoUrl
    ? `<img src="${a(sender.logoUrl)}" alt="${a(sender.fromName)}" height="40" style="display:inline-block;height:40px;width:auto;border:0;" />`
    : `<span style="color:${isLightColour(bg) ? '#111111' : '#ffffff'};font-size:20px;font-weight:bold;">${a(sender.fromName)}</span>`;
  return `<mj-section background-color="${bg}" padding="24px"><mj-column><mj-text align="center" padding="0px">${logo}</mj-text></mj-column></mj-section>`;
}

/**
 * The footer, on the colour the merchant picked. Its text is that colour
 * taken towards black (on a light footer) or white (on a dark one), so it
 * stays readable and in the same family as the background.
 */
function renderFooter(
  sender: SenderBranding,
  s: CampaignSettings,
  note?: string | null,
): string {
  const bg = s.footerBackground;
  const light = isLightColour(bg);
  const ink = (amount: number) =>
    towards(bg, light ? 'black' : 'white', amount);
  const strong = ink(light ? 0.72 : 0.62);
  const soft = ink(light ? 0.6 : 0.5);
  const link = ink(light ? 0.8 : 0.72);
  // A light footer the same colour as the email gets a hairline above it.
  const rule =
    light && bg.toLowerCase() === s.contentBackground.toLowerCase()
      ? ` border-top="1px solid ${ink(0.1)}"`
      : '';
  const year = new Date().getFullYear();
  const social = renderSocial(
    sender,
    'center',
    '0 0 16px 0',
    iconBackground(bg),
  );
  const tagline = sender.footerTagline
    ? `<mj-text align="center" color="${strong}" font-size="12px" padding="0 0 8px 0">${a(sender.footerTagline)}</mj-text>`
    : '';
  const address = sender.companyAddress ? ` | ${a(sender.companyAddress)}` : '';
  const last = note?.trim()
    ? `<mj-text align="center" color="${soft}" font-size="11px" line-height="1.5" padding="0px">${a(note.trim())}</mj-text>`
    : `<mj-text align="center" color="${soft}" font-size="11px" padding="0px">No longer want to receive these emails? <a href="{{unsubscribeUrl}}" style="color:${link};">Unsubscribe</a></mj-text>`;
  return `<mj-section background-color="${bg}" padding="32px 24px"${rule}><mj-column>${social}${tagline}<mj-text align="center" color="${strong}" font-size="11px" line-height="1.5" padding="0 0 6px 0">${a(sender.fromName)}${address}</mj-text><mj-text align="center" color="${soft}" font-size="11px" padding="0 0 6px 0">&copy; ${year} | All rights reserved.</mj-text>${last}</mj-column></mj-section>`;
}

/** The MJML for a campaign. Exported for tests. */
export function buildCampaignMjml(
  content: CampaignContent,
  ctx: RenderContext,
): string {
  const s = content.settings;
  const fonts = emailFonts(s.font, ctx.storeFonts);
  const body = content.blocks.map((b) => renderBlock(b, s, ctx)).join('');

  return `<mjml lang="en">
<mj-head>
<mj-title>${a(ctx.subject ?? '')}</mj-title>
${fonts.load.map((f) => `<mj-font name="${f}" href="${googleFontHref(f)}" />`).join('\n')}
${ctx.previewText?.trim() ? `<mj-preview>${a(ctx.previewText.trim())}${PREVIEW_FILLER}</mj-preview>` : ''}
<mj-attributes>
<mj-all font-family="${fonts.body}" />
<mj-text color="${s.textColor}" font-size="16px" line-height="1.6" padding="0px" />
<mj-section padding="0px" />
<mj-column padding="0px" />
<mj-image padding="0px" />
</mj-attributes>
<mj-style inline="inline">
.sc-text p { margin: 0 0 12px 0; }
.sc-text h1 { font-size: 30px; line-height: 1.2; margin: 0 0 12px 0; font-weight: 600; }
.sc-text h2 { font-size: 24px; line-height: 1.25; margin: 0 0 10px 0; font-weight: 600; }
.sc-text h3 { font-size: 19px; line-height: 1.3; margin: 0 0 8px 0; font-weight: 600; }
.sc-text h1, .sc-text h2, .sc-text h3 { font-family: ${fonts.heading}; }
.sc-text ul, .sc-text ol { margin: 0 0 12px 0; padding-left: 22px; }
.sc-text li { margin: 0 0 4px 0; }
</mj-style>
<mj-style>
@media only screen and (max-width: 480px) {
  .sc-frame { height: 150px !important; padding-top: 16px !important; }
  .sc-frame img { max-height: 150px !important; }
}
</mj-style>
</mj-head>
<mj-body width="600px" background-color="${s.background}">
${renderHeader(ctx.sender)}
${body}
${renderFooter(ctx.sender, s, ctx.footerNote)}
</mj-body>
</mjml>`;
}

export async function renderCampaignEmail(
  content: CampaignContent,
  ctx: RenderContext,
): Promise<{ html: string; warnings: string[] }> {
  const result = await mjml2html(buildCampaignMjml(content, ctx), {
    validationLevel: 'soft',
    keepComments: false,
  });
  return {
    html: result.html,
    warnings: (result.errors ?? []).map((e) =>
      `${e.tagName ?? ''} ${e.message}`.trim(),
    ),
  };
}
