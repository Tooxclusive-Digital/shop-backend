import {
  hasContent,
  productIdsIn,
  readCampaignContent,
} from '../content/campaign-content';
import { campaignLink } from '../render/campaign-links';
import { emailFonts, storeFontStack } from '../render/campaign-fonts';
import { cleanCampaignText } from '../render/campaign-text';
import {
  buildCampaignMjml,
  isLightColour,
  renderCampaignEmail,
} from '../render/render-campaign-email';

describe('readCampaignContent', () => {
  it('reads image-only campaigns from before the builder', () => {
    const content = readCampaignContent(
      JSON.stringify({
        blocks: [
          {
            imageUrl: 'https://cdn.example/a.jpg',
            linkUrl: 'x.com',
            width: 'full',
          },
          { imageUrl: 'https://cdn.example/b.jpg', alt: 'B', width: 'half' },
          { imageUrl: 'https://cdn.example/c.jpg', width: 'half' },
          { imageUrl: 'https://cdn.example/d.jpg', width: 'half' },
        ],
      }),
    );

    expect(content.version).toBe(2);
    expect(content.blocks.map((b) => b.type)).toEqual([
      'image',
      'images',
      'images',
    ]);
    expect(content.blocks[0]).toMatchObject({
      src: 'https://cdn.example/a.jpg',
      href: 'x.com',
      fullWidth: true,
    });
    // Two halves share a row; a lone half keeps its half-width column.
    expect(content.blocks[1]).toMatchObject({ columns: 2 });
    expect((content.blocks[1] as any).images).toHaveLength(2);
    expect((content.blocks[1] as any).images[0].alt).toBe('B');
    expect((content.blocks[2] as any).images).toHaveLength(1);
  });

  it('drops unknown blocks and bad values instead of failing', () => {
    const content = readCampaignContent({
      version: 2,
      settings: { background: 'red', font: 'comic' },
      blocks: [
        { id: 'a', type: 'spacer', height: 9999 },
        { id: 'b', type: 'marquee' },
        { id: 'c', type: 'divider', color: 'javascript:alert(1)' },
      ],
    });

    expect(content.settings.background).toBe('#ffffff');
    expect(content.settings.font).toBe('sans');
    expect(content.blocks).toHaveLength(2);
    expect(content.blocks[0]).toMatchObject({ type: 'spacer', height: 160 });
    expect(content.blocks[1]).toMatchObject({ color: '#e5e5e5' });
  });

  it('never throws on content it cannot parse', () => {
    expect(readCampaignContent('{not json').blocks).toEqual([]);
    expect(hasContent(readCampaignContent(null))).toBe(false);
  });

  it('lists each product once', () => {
    const content = readCampaignContent({
      version: 2,
      blocks: [
        { type: 'product', productId: 'p1' },
        { type: 'products', productIds: ['p1', 'p2'] },
      ],
    });
    expect(productIdsIn(content)).toEqual(['p1', 'p2']);
  });
});

describe('campaignLink', () => {
  const ctx = {
    storeHosts: new Set(['shop.example']),
    campaignId: 'c1',
  };

  it('tags links to the store, and only those', () => {
    const tagged = new URL(campaignLink('https://www.shop.example/p/1', ctx));
    expect(tagged.searchParams.get('utm_campaign')).toBe('c1');
    expect(tagged.searchParams.get('utm_medium')).toBe('email');

    expect(campaignLink('https://instagram.com/shop', ctx)).toBe(
      'https://instagram.com/shop',
    );
  });

  it("keeps the merchant's own tags", () => {
    const url = new URL(
      campaignLink('https://shop.example/?utm_source=own', ctx),
    );
    expect(url.searchParams.get('utm_source')).toBe('own');
    expect(url.searchParams.get('utm_campaign')).toBeNull();
  });

  it('adds a scheme, and refuses links that are not web, mail or phone', () => {
    expect(campaignLink('shop.example/a', { ...ctx, campaignId: null })).toBe(
      'https://shop.example/a',
    );
    expect(campaignLink('javascript:alert(1)', ctx)).toBe('');
    expect(campaignLink('mailto:hi@shop.example', ctx)).toBe(
      'mailto:hi@shop.example',
    );
  });
});

describe('cleanCampaignText', () => {
  it('keeps the words of a bad link and drops what runs', () => {
    const html = cleanCampaignText(
      '<p>Hi <a href="javascript:alert(1)">there</a><script>x()</script> <a href="shop.example">shop</a></p>',
      {
        storeHosts: new Set(['shop.example']),
        campaignId: 'c1',
        linkColor: '#123456',
      },
    );
    expect(html).not.toContain('script');
    expect(html).not.toContain('javascript');
    expect(html).toContain('<span>there</span>');
    expect(html).toContain('utm_campaign=c1');
    expect(html).toContain('color:#123456');
  });

  it('keeps text colour from the editor, and only real colours', () => {
    const ctx = {
      storeHosts: new Set<string>(),
      campaignId: null,
      linkColor: '#000',
    };
    const html = cleanCampaignText(
      '<p><span style="color: #dc2626">Red</span> <span style="color: rgb(31, 77, 58)">Green</span> <span style="color: url(x)">Bad</span></p>',
      ctx,
    );
    expect(html).toContain('color:#dc2626');
    expect(html).toContain('color:rgb(31, 77, 58)');
    expect(html).not.toContain('url(');
  });
});

describe('email fonts', () => {
  it("turns the storefront's stacks into ones an inbox can use", () => {
    expect(
      storeFontStack('Cormorant Garamond, Georgia, ui-serif, serif'),
    ).toEqual({
      stack: "'Cormorant Garamond', Georgia, 'Times New Roman', Times, serif",
      google: 'Cormorant Garamond',
    });
    expect(
      storeFontStack('Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif')
        ?.stack,
    ).toBe(
      "'Plus Jakarta Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif",
    );
    // Installed fonts are named but never fetched.
    expect(storeFontStack('Georgia, serif')?.google).toBeNull();
    // A stack with no particular font, or a name that isn't one.
    expect(storeFontStack('ui-sans-serif, system-ui')).toBeNull();
    expect(storeFontStack("Evil'; } body { x")).toBeNull();
    expect(storeFontStack(undefined)).toBeNull();
  });

  it("uses the store's heading and body fonts only when asked", () => {
    const store = {
      sans: 'Plus Jakarta Sans, sans-serif',
      heading: 'Cormorant Garamond, serif',
    };
    expect(emailFonts('sans', store).load).toEqual([]);
    const fonts = emailFonts('store', store);
    expect(fonts.load).toEqual(['Plus Jakarta Sans', 'Cormorant Garamond']);
    expect(fonts.heading).toContain('Cormorant Garamond');
    expect(fonts.body).toContain('Plus Jakarta Sans');
    // No theme fonts: the everyday sans.
    expect(emailFonts('store', null).body).toContain('Helvetica');
  });
});

describe('renderCampaignEmail', () => {
  const sender = {
    fromName: 'Ivory Lane',
    logoUrl: null,
    brandColor: '#1f4d3a',
    companyAddress: null,
    footerTagline: null,
    socialLinks: {},
  };

  it('renders every kind of block without MJML warnings', async () => {
    const content = readCampaignContent({
      version: 2,
      blocks: [
        { type: 'image', src: 'https://cdn.example/a.jpg', alt: 'A' },
        { type: 'text', html: '<h2>Hello</h2><p>World</p>' },
        { type: 'button', label: 'Shop', href: 'https://shop.example' },
        { type: 'products', productIds: ['p1', 'gone'], columns: 3 },
        {
          type: 'imageText',
          image: { src: 'https://cdn.example/b.jpg' },
          html: '<p>Beside</p>',
          imageSide: 'right',
        },
        { type: 'divider' },
        { type: 'spacer' },
      ],
    });

    const { html, warnings } = await renderCampaignEmail(content, {
      subject: 'Hi',
      previewText: 'Seven boxes',
      sender,
      products: new Map([
        [
          'p1',
          {
            id: 'p1',
            name: 'Box & <Co>',
            url: 'https://shop.example/products/box',
            image: null,
            price: '₦145,000',
          },
        ],
      ]),
      links: { storeHosts: new Set(['shop.example']), campaignId: 'c1' },
    });

    expect(warnings).toEqual([]);
    expect(html).toContain('Seven boxes');
    expect(html).toContain('Box &amp; &lt;Co&gt;');
    expect(html).toContain('{{unsubscribeUrl}}');
    expect(html).toContain('utm_campaign=c1');
  });

  it('puts a caps link under the price when the grid asks for one', async () => {
    const product = {
      id: 'p1',
      name: 'Box',
      url: 'https://shop.example/products/box',
      image: null,
      price: '₦145,000',
    };
    const render = (buttonStyle?: string) =>
      renderCampaignEmail(
        readCampaignContent({
          version: 2,
          blocks: [
            {
              type: 'products',
              productIds: ['p1'],
              buttonLabel: 'Shop now',
              ...(buttonStyle ? { buttonStyle } : {}),
            },
          ],
        }),
        {
          subject: 'Hi',
          previewText: '',
          sender,
          products: new Map([['p1', product]]),
          links: { storeHosts: new Set(['shop.example']), campaignId: 'c1' },
        },
      );

    const link = await render('link');
    expect(link.warnings).toEqual([]);
    expect(link.html).toContain('SHOP NOW');
    expect(link.html).not.toContain('Shop now');
    expect(link.html.indexOf('₦145,000')).toBeLessThan(
      link.html.indexOf('SHOP NOW'),
    );

    // Grids saved before the choice, and anything unknown, keep the button.
    for (const b of [await render(), await render('neon')]) {
      expect(b.html).toContain('Shop now');
      expect(b.html).not.toContain('SHOP NOW');
    }
  });

  it('keeps product links and buttons readable, and takes their colours', async () => {
    const product = {
      id: 'p1',
      name: 'Box',
      url: 'https://shop.example/products/box',
      image: null,
      price: '₦145,000',
    };
    const render = (block: Record<string, unknown>) =>
      renderCampaignEmail(
        readCampaignContent({
          version: 2,
          // A white brand: links and buttons default to it.
          settings: {
            linkColor: '#ffffff',
            buttonColor: '#ffffff',
            textColor: '#16332a',
          },
          blocks: [
            {
              type: 'products',
              productIds: ['p1'],
              buttonLabel: 'Shop now',
              ...block,
            },
          ],
        }),
        {
          subject: 'Hi',
          previewText: '',
          sender,
          products: new Map([['p1', product]]),
          links: { storeHosts: new Set(['shop.example']), campaignId: 'c1' },
        },
      );
    const linkColourOf = (html: string) =>
      /style="color:(#[0-9a-f]{3,6});text-decoration:underline;text-underline-offset:4px;">SHOP NOW/i.exec(
        html,
      )?.[1];

    // The caps link takes the text colour, not the white link colour...
    expect(linkColourOf((await render({ buttonStyle: 'link' })).html)).toBe(
      '#16332a',
    );
    // ...or its own.
    expect(
      linkColourOf(
        (await render({ buttonStyle: 'link', buttonColor: '#a3262a' })).html,
      ),
    ).toBe('#a3262a');

    // A white button gets dark text; a chosen text colour wins.
    expect((await render({})).html).toMatch(
      /background:#ffffff[^>]*>[\s\S]{0,400}color:#1a1a1a/i,
    );
    const own = await render({
      buttonColor: '#16332a',
      buttonTextColor: '#f5e6c8',
    });
    expect(own.html).toContain('#16332a');
    expect(own.html).toContain('#f5e6c8');
    expect(own.warnings).toEqual([]);
  });

  it("loads the store's fonts and puts the heading font on headings", async () => {
    const content = readCampaignContent({
      version: 2,
      settings: { font: 'store' },
      blocks: [{ type: 'text', html: '<h2>Hello</h2><p>World</p>' }],
    });
    expect(content.settings.font).toBe('store');

    const { html, warnings } = await renderCampaignEmail(content, {
      sender,
      products: new Map(),
      links: { storeHosts: new Set(), campaignId: null },
      storeFonts: {
        sans: 'Plus Jakarta Sans, sans-serif',
        heading: 'Cormorant Garamond, Georgia, serif',
      },
    });

    expect(warnings).toEqual([]);
    expect(html).toContain('family=Plus+Jakarta+Sans');
    expect(html).toContain('family=Cormorant+Garamond');
    expect(html).toMatch(/<h2 style="[^"]*Cormorant Garamond/);
  });

  describe('footer colour', () => {
    const ctx = {
      sender,
      products: new Map(),
      links: { storeHosts: new Set<string>(), campaignId: null },
    };
    const footer = (mjml: string) =>
      mjml.slice(mjml.lastIndexOf('<mj-section'));

    it('matches the email when none was picked, with a hairline above', () => {
      const content = readCampaignContent({
        version: 2,
        settings: { contentBackground: '#fdfbf7' },
        blocks: [],
      });
      expect(content.settings.footerBackground).toBe('#fdfbf7');

      const f = footer(buildCampaignMjml(content, ctx));
      expect(f).toContain('background-color="#fdfbf7"');
      expect(f).toContain('border-top="1px solid');
      expect(f).not.toContain('#111111');
    });

    it('uses light text on a dark footer, and no hairline', async () => {
      const content = readCampaignContent({
        version: 2,
        settings: { footerBackground: '#0f2b20' },
        blocks: [],
      });
      const f = footer(buildCampaignMjml(content, ctx));
      expect(f).toContain('background-color="#0f2b20"');
      expect(f).not.toContain('border-top');
      // Every footer text colour is lighter than the background.
      const colours = [
        ...f.matchAll(/(?<!background-)color[=:]"?(#[0-9a-f]{6})/g),
      ].map((m) => m[1]);
      expect(colours.length).toBeGreaterThan(0);
      colours.forEach((c) => expect(isLightColour(c)).toBe(true));

      const { warnings } = await renderCampaignEmail(content, ctx);
      expect(warnings).toEqual([]);
    });

    it('ignores a colour that is not hex', () => {
      const content = readCampaignContent({
        version: 2,
        settings: { footerBackground: 'url(x)' },
        blocks: [],
      });
      expect(content.settings.footerBackground).toBe('#ffffff');
    });
  });
});
