import {
  defaultSettings,
  type CampaignBlock,
  type CampaignSettings,
} from 'src/domains/campaigns/content/campaign-content';
import type { StoreFonts } from 'src/domains/campaigns/render/campaign-fonts';
import {
  isLightColour,
  renderCampaignEmail,
  type ProductCard,
  type SenderBranding,
} from 'src/domains/campaigns/render/render-campaign-email';
import { esc } from '../layout';
import { attachPlainText } from '../layout/plain-text';

/**
 * How the store's newsletters look: its header and footer from email
 * settings, and the fonts and colours of its last campaign.
 */
export type NewsletterLook = {
  sender: SenderBranding;
  settings: CampaignSettings;
  storeFonts: StoreFonts | null;
};

export interface AbandonedCartTemplateData {
  storeName: string;
  look?: NewsletterLook;
  customerName?: string | null;
  cartTotal: string;
  currency: string;
  items: {
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string | null;
  }[];
  recoveryUrl: string;
  abandonedAt?: string | null;
}

/** Items shown as products; any more are counted in a line under them. */
const MAX_SHOWN = 6;

/** A store that has never set up its email: its name on the default look. */
export function plainNewsletterLook(storeName: string): NewsletterLook {
  return {
    sender: {
      fromName: storeName,
      logoUrl: null,
      brandColor: null,
      companyAddress: null,
      footerTagline: null,
      socialLinks: {},
    },
    settings: defaultSettings(null),
    storeFonts: null,
  };
}

export const abandonedCartSubject = (storeName: string) =>
  `You left something in your cart at ${storeName}`;

/**
 * The cart reminder, built like one of the store's newsletters: its
 * header, fonts and colours, then the items left in the cart as products
 * with their photos (an item without one is still listed), the total and
 * a button back to the cart.
 */
export async function abandonedCartHtml(
  d: AbandonedCartTemplateData,
): Promise<string> {
  const look = d.look ?? plainNewsletterLook(d.storeName);
  const s = look.settings;
  const firstName = d.customerName?.trim().split(/\s+/)[0];
  const headline = firstName
    ? `${firstName}, you left something behind`
    : 'You left something behind';
  const intro = `Your cart at ${d.storeName} is saved and ready when you are.`;
  const note = `You’re getting this because you added items to your cart at ${d.storeName}. If it wasn’t you, you can ignore this email.`;

  const shown = d.items.slice(0, MAX_SHOWN);
  const more = d.items.length - shown.length;
  const priceOf = (i: AbandonedCartTemplateData['items'][number]) =>
    i.quantity > 1 ? `${i.quantity} × ${i.unitPrice}` : i.unitPrice;

  // Items with a photo are shown as products; any without one are listed
  // under them by name, so the photos stay an even grid. A product opens
  // the saved cart, not its own page: the point is to finish this order.
  const products = new Map<string, ProductCard>();
  const unpictured: typeof shown = [];
  shown.forEach((item, n) => {
    const image = item.imageUrl?.trim();
    if (!image) {
      unpictured.push(item);
      return;
    }
    const id = `item-${n}`;
    products.set(id, {
      id,
      name: item.name,
      url: d.recoveryUrl,
      image,
      price: priceOf(item),
    });
  });
  const ids = [...products.keys()];

  const productStyle = {
    showPrice: true,
    buttonLabel: '',
    buttonStyle: 'link' as const,
    buttonColor: '',
    buttonTextColor: '',
  };
  // The newsletter's button colour, unless it wouldn't show on the email
  // (a white brand colour on a white email): then its text colour.
  const fill =
    isLightColour(s.buttonColor) === isLightColour(s.contentBackground)
      ? s.textColor
      : s.buttonColor;

  const blocks: CampaignBlock[] = [
    {
      id: 'intro',
      type: 'text',
      padding: 'large',
      align: 'center',
      html: `<h1>${esc(headline)}</h1><p>${esc(intro)}</p>`,
    },
  ];
  if (ids.length === 1) {
    blocks.push({
      id: 'items',
      type: 'product',
      productId: ids[0],
      ...productStyle,
    });
  } else if (ids.length > 1) {
    blocks.push({
      id: 'items',
      type: 'products',
      productIds: ids,
      // Three side by side rather than two and a gap.
      columns: ids.length === 3 ? 3 : 2,
      // Shop photos come in all shapes; the names should still line up.
      evenImages: true,
      ...productStyle,
    });
  }
  if (unpictured.length) {
    blocks.push({
      id: 'listed',
      type: 'text',
      padding: 'small',
      align: 'center',
      html: unpictured
        .map(
          (i) => `<p><strong>${esc(i.name)}</strong><br>${esc(priceOf(i))}</p>`,
        )
        .join(''),
    });
  }
  if (more > 0) {
    blocks.push({
      id: 'more',
      type: 'text',
      padding: 'small',
      align: 'center',
      html: `<p>And ${more} more ${more === 1 ? 'item' : 'items'} in your cart.</p>`,
    });
  }
  blocks.push(
    {
      id: 'total',
      type: 'text',
      padding: 'small',
      align: 'center',
      html: `<p>Cart total <strong>${esc(d.cartTotal)}</strong></p>`,
    },
    {
      id: 'finish',
      type: 'button',
      padding: 'small',
      align: 'center',
      label: 'Finish my order',
      href: d.recoveryUrl,
      color: fill,
      textColor: isLightColour(fill) ? '#111111' : '#ffffff',
      rounded: true,
      fullWidth: false,
    },
    {
      id: 'expiry',
      type: 'text',
      padding: 'medium',
      align: 'center',
      html: '<p>The link to your cart works for 48 hours.</p>',
    },
  );

  const { html } = await renderCampaignEmail(
    { version: 2, settings: s, blocks },
    {
      subject: abandonedCartSubject(d.storeName),
      previewText: `Your cart at ${d.storeName} is saved. Finish your order before it sells out.`,
      sender: look.sender,
      products,
      // Nothing to tag: this isn't a campaign, and the cart link must
      // reach the store as it is.
      links: { storeHosts: new Set(), campaignId: null },
      storeFonts: look.storeFonts,
      footerNote: note,
    },
  );

  const text = [
    headline,
    intro,
    [
      ...d.items.map((i) => `- ${i.name}: ${priceOf(i)}`),
      `Cart total: ${d.cartTotal}`,
    ].join('\n'),
    `Finish my order: ${d.recoveryUrl}`,
    'The link to your cart works for 48 hours.',
    note,
  ].join('\n\n');

  return attachPlainText(html, text);
}
