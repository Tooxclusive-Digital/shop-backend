import { z } from 'zod';
import { AnnouncementsSchema } from './announcements.schema';

export const PaymentMethods = [
  'visa',
  'mastercard',
  'verve',
  'amex',
  'discover',
  'paypal',
  'apple_pay',
  'google_pay',
  'bank_transfer',
] as const;

export type PaymentMethod = (typeof PaymentMethods)[number];

const PaymentMethodEnum = z.enum(PaymentMethods);

/**
 * A logo location: either an absolute URL (a CDN) or a root-relative
 * path (an asset served from /public, which is how andrea ships
 * Emilia's logo). z.string().url() rejects the second, so every save
 * from a theme using a local asset failed on a value that was correct.
 */
const LogoUrlSchema = z
  .string()
  .refine((v) => v.startsWith('/') || /^https?:\/\//.test(v), {
    message: 'Must be an absolute http(s) URL or a root-relative path',
  });
const PaymentsOverrideSchema = z
  .object({
    enabled: z.boolean().optional(),

    methods: z.record(PaymentMethodEnum, z.boolean()).optional(),
  })
  .strict();

// Local gallery ("Real Brides"): admin-editable seed items standing in for
// a real Instagram feed integration we don't have yet. Typed strictly so
// a merchant can safely update urls/captions via the override mechanism;
// other homepage section types stay untyped passthrough below.
const LocalGalleryItemSchema = z
  .object({
    id: z.string().min(1),
    url: z.string().min(1),
    type: z.enum(['image', 'video']),
    caption: z.string().optional(),
    instagramUrl: z.string().optional(),
    poster: z.string().optional(),
  })
  .strict();

const LocalGallerySectionSchema = z
  .object({
    type: z.literal('localGallery'),
    enabled: z.boolean().optional(),

    title: z.string().optional(),
    subtitle: z.string().optional(),
    handle: z.string().optional(),

    ctaLabel: z.string().optional(),
    ctaHref: z.string().optional(),

    maxItems: z.number().int().positive().optional(),

    layout: z
      .object({
        columns: z.union([z.literal(3), z.literal(4)]).optional(),
        gap: z.string().optional(),
        aspectRatio: z.string().optional(),
      })
      .strict()
      .optional(),

    adminPath: z.string().optional(),
    dataPath: z.string().optional(),

    seed: z.array(LocalGalleryItemSchema).optional(),
  })
  .strict();

const HomeSectionSchema = z.union([
  LocalGallerySectionSchema,
  // other section types (pricingCards, etc.) not yet typed for override
  z.record(z.unknown()),
]);

export const StorefrontOverridesV1Schema = z
  .object({
    ui: z
      .object({
        headerMenu: z
          .object({
            shop: z.boolean().optional(),
            about: z.boolean().optional(),
            contact: z.boolean().optional(),
            blog: z.boolean().optional(),
          })
          .strict()
          .optional(),

        // Store/theme-level product & account display defaults — allowed
        // passthrough since these vary by theme (e.g. andrea's QUOTE
        // context vs modave's CART context) and aren't merchant-editable
        // through a dedicated UI yet.
        quickView: z.record(z.unknown()).optional(),
        pricing: z.record(z.unknown()).optional(),
        product: z.record(z.unknown()).optional(),
        account: z.record(z.unknown()).optional(),

        // Offer and email popups and top bar messages, with dates
        // (announcements.schema.ts). The customiser always sends the
        // whole list, and arrays replace on merge.
        announcements: AnnouncementsSchema.optional(),
      })
      .strict()
      .optional(),
    theme: z
      .object({
        assets: z
          .object({
            logoUrl: LogoUrlSchema.optional(),
          })
          .strict() // 🔥 catches logoUr
          .optional(),
      })
      .passthrough() // allow future theme keys
      .optional(),

    seo: z
      .object({
        title: z.string().optional(),
        description: z.string().optional(),
        favicon: z
          .object({
            ico: z.string().optional(),
            png: z.string().optional(),
            svg: z.string().optional(),
            appleTouch: z.string().optional(),
          })
          .optional(),
        ogImage: z
          .object({
            url: z.string().optional(),
            alt: z.string().optional(),
          })
          .optional(),
      })
      .optional(),

    header: z
      .object({
        topBar: z
          .object({
            enabled: z.boolean().optional(),
            autoplay: z
              .object({
                enabled: z.boolean().optional(),
                intervalMs: z.number().int().min(3000).max(60000).optional(),
              })
              .strict()
              .optional(),
            slides: z.array(z.object({ text: z.string().min(1) })).optional(),
          })
          .strict()
          .optional(),

        nav: z
          .object({
            enabled: z.boolean().optional(),
            // Theme-specific nav layout, e.g. andrea's "V3" pill nav.
            variant: z.string().optional(),
            items: z
              .array(
                z
                  .object({
                    label: z.string().min(1),
                    href: z.string().min(1),
                  })
                  .strict(),
              )
              .optional(),
            icons: z
              .object({
                search: z.boolean().optional(),
                account: z.boolean().optional(),
                wishlist: z.boolean().optional(),
                cart: z.boolean().optional(),
                quote: z.boolean().optional(),
                // The display-currency selector; on unless false.
                currency: z.boolean().optional(),
              })
              .strict()
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),

    footer: z
      .object({
        brand: z
          .object({
            logoUrl: LogoUrlSchema.optional(),
            blurb: z.string().optional(),
          })
          .optional(),
        newsletter: z
          .object({
            enabled: z.boolean().optional(),
            title: z.string().optional(),
            description: z.string().optional(),
            placeholder: z.string().optional(),
            ctaLabel: z.string().optional(),
          })
          .optional(),
        bottomBar: z
          .object({
            leftText: z.string().optional(),
            payments: PaymentsOverrideSchema.optional(),
          })
          .optional(),

        // Edited by the customiser's footer panel. These were missing,
        // so every save from that panel was rejected: the editor spreads
        // the whole resolved footer into its payload, and .strict() at
        // the root turns any unlisted key into a hard failure rather
        // than dropping it.
        social: z
          .array(
            z
              .object({
                platform: z.string().min(1),
                href: z.string().optional(),
              })
              .passthrough(),
          )
          .optional(),

        contacts: z
          .object({
            title: z.string().optional(),
            lines: z.array(z.string()).optional(),
          })
          .passthrough()
          .optional(),

        whatsapp: z
          .object({
            enabled: z.boolean().optional(),
            agents: z
              .array(
                z
                  .object({
                    phone: z.string().optional(),
                  })
                  .passthrough(),
              )
              .optional(),
          })
          .passthrough()
          .optional(),

        // Theme-owned layout the footer panel does not edit, but does
        // resend because of that same spread. Accepted as passthrough
        // rather than modelled: these belong to the theme, and a schema
        // that described them would have to track every theme's footer
        // shape to stay correct.
        variant: z.string().optional(),
        columns: z.array(z.unknown()).optional(),
        appFooter: z.record(z.unknown()).optional(),
      })
      // Strict now that the list is wide enough to be usable: without it
      // a widened schema silently accepts typos (footer.brnad) that the
      // old three-key whitelist rejected by accident.
      .strict()
      .optional(),
    pages: z
      .object({
        // -----------------------------
        // HOME PAGE
        // -----------------------------
        home: z
          .object({
            hero: z
              .object({
                enabled: z.boolean().optional(),

                image: z
                  .object({
                    src: z.string().min(1).optional(),
                    alt: z.string().optional(),
                  })
                  .optional(),

                content: z
                  .object({
                    eyebrow: z.string().optional(),
                    heading: z.string().optional(),
                    description: z.string().optional(),
                    cta: z
                      .object({
                        label: z.string().optional(),
                        href: z.string().optional(),
                      })
                      .optional(),
                  })
                  .optional(),

                // The default-v1 base itself ships text and className as
                // null. Editors resend the resolved pages on every save,
                // so a store that never set the strip failed any Contact
                // or About save with "Invalid configuration".
                bottomStrip: z
                  .object({
                    enabled: z.boolean().optional(),
                    text: z.string().nullish(),
                    className: z.string().nullish(),
                  })
                  .optional(),

                // ⚠️ allow existing config keys you don't edit yet
                variant: z.string().optional(),
                layout: z.record(z.unknown()).optional(),
                overlay: z.record(z.unknown()).optional(),
              })
              .optional(),

            // homepage content blocks
            sections: z.array(HomeSectionSchema).optional(),

            // legacy / embedded contact on home (safe passthrough)
            contact: z.record(z.unknown()).optional(),
          })
          .optional(),

        // -----------------------------
        // ABOUT PAGE
        // -----------------------------
        about: z
          .object({
            version: z.number().int().optional(),
            seo: z.record(z.unknown()).optional(),

            // full sections array (AboutEditor sends this)
            sections: z.array(z.unknown()).optional(),
          })
          .optional(),

        // -----------------------------
        // CONTACT PAGE (future-safe)
        // -----------------------------
        contact: z
          .object({
            version: z.number().int().optional(),
            seo: z.record(z.unknown()).optional(),
            sections: z.array(z.unknown()).optional(),
          })
          .optional(),

        // -----------------------------
        // TESTIMONIALS PAGE (Google reviews, etc. — generic/shared,
        // not theme-specific)
        // -----------------------------
        testimonials: z
          .object({
            version: z.number().int().optional(),
            seo: z.record(z.unknown()).optional(),
            sections: z.array(z.unknown()).optional(),
          })
          .optional(),

        // -----------------------------
        // SERVICES PAGE (Hero + pricing tiers — generic/shared, not
        // theme-specific)
        // -----------------------------
        services: z
          .object({
            version: z.number().int().optional(),
            seo: z.record(z.unknown()).optional(),
            sections: z.array(z.unknown()).optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .strict();
