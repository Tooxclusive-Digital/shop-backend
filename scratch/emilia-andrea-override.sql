-- ============================================================================
-- Create a fresh DRAFT storefront_overrides row for Emilia Duncan's store,
-- pointed at the "andrea" theme + her real content.
--
-- CONTEXT: her original draft AND published override rows were both
-- accidentally DELETEd from storefront_overrides. No backup/PITR was
-- available on Railway, so this rebuilds a fresh draft from the content
-- captured earlier this session. This is NOT necessarily byte-identical to
-- whatever was live before — if any edits were made through the admin UI
-- after this file was last generated, those are lost and would need to be
-- redone manually.
--
-- Known ids (re-verify store/company/base still exist before running —
-- deleting storefront_overrides should NOT have cascaded to these, but
-- confirm first):
--   store_id   = 019fde27-3bb7-72da-97f8-fbbd0cf47118
--   company_id = 019fde26-8dfc-7ce7-af4c-d5adf426c0d2
--   base_id    = 019ba4f1-408c-7c1d-ae05-03e454fe3c93
--
-- This INSERT creates only a DRAFT (status = 'draft'). It will NOT go live
-- on her storefront until published through the normal publish flow
-- (POST admin/stores/:storeId/override/publish) — do that deliberately
-- once you've reviewed the draft, not as an accidental next step.
--
-- Run andrea-theme-insert.sql FIRST (so the theme_id subquery below finds
-- a row), then run this. Not executed automatically — review before running.
-- ============================================================================

INSERT INTO storefront_overrides (
  id, company_id, store_id, base_id, theme_id,
  theme, ui, seo, header, footer, pages,
  status, created_at, updated_at
)
VALUES (
  gen_random_uuid(),
  '019fde26-8dfc-7ce7-af4c-d5adf426c0d2',
  '019fde27-3bb7-72da-97f8-fbbd0cf47118',
  '019ba4f1-408c-7c1d-ae05-03e454fe3c93',
  (SELECT id FROM storefront_themes WHERE key = 'andrea' AND company_id IS NULL),

  '{
    "assets": {
      "logoUrl": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd79-d05d-76d2-aaa1-c0acf8035324-logo.png"
    },
    "mode": { "default": "light", "strategy": "class", "darkClass": "dark" },
    "fonts": {
      "sans": "Cormorant Garamond, Georgia, ui-serif, serif",
      "heading": "Cormorant Garamond, Georgia, ui-serif, serif",
      "mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    },
    "colors": {
      "light": {
        "background": "oklch(0.99 0 0)",
        "foreground": "oklch(0.12 0 0)",
        "primary": "oklch(0.677 0.179 14.1)",
        "primaryForeground": "oklch(0.98 0 0)",
        "secondary": "oklch(0.95 0 0)",
        "secondaryForeground": "oklch(0.25 0 0)"
      },
      "dark": {
        "background": "oklch(0.145 0 0)",
        "foreground": "oklch(0.985 0 0)",
        "primary": "oklch(0.677 0.179 14.1)",
        "primaryForeground": "oklch(0.12 0 0)"
      }
    },
    "radius": { "base": "0.25rem" },
    "components": {
      "button": { "radius": "none" },
      "card": { "radius": "none" }
    }
  }'::jsonb,

  '{
    "quickView": { "enabled": true, "detailsVariant": "V2" },
    "pricing": { "showPriceInDetails": "always" },
    "product": {
      "galleryVariant": "V2",
      "showWishlistButton": true,
      "productDetails": { "context": "QUOTE", "variant": "V2", "showInfoSections": false },
      "recommendations": { "variant": "TABBED", "defaultTab": "collection" },
      "productCardVariant": "HOVER_ACTIONS"
    },
    "account": {
      "headerNav": { "showRewardIcon": false, "showWishlistIcon": false, "showOurStoresIcon": false }
    }
  }'::jsonb,

  '{
    "title": "Emilia Duncan | Luxury Bridal & Wedding Makeup Artist",
    "description": "Emilia Duncan is a luxury bridal and wedding makeup artist creating timeless, elegant looks for your most important day.",
    "siteName": "Emilia Duncan",
    "canonicalBaseUrl": "https://emiliaduncan.co.uk",
    "favicon": {
      "svg": "/favicons/emilia-duncan.svg",
      "png": "/favicons/emilia-duncan.png",
      "ico": "/favicons/favicon.ico",
      "appleTouch": "/favicons/apple-touch-icon.png"
    },
    "ogImage": {
      "url": "/images/og.jpg",
      "alt": "Emilia Duncan – Luxury Bridal Makeup Artist"
    }
  }'::jsonb,

  '{
    "topBar": {
      "enabled": false,
      "autoplay": { "enabled": true, "intervalMs": 10000 },
      "slides": [{ "text": "NOW BOOKING 2026 & 2027 BRIDES" }]
    },
    "nav": {
      "enabled": true,
      "variant": "V3",
      "items": [
        { "label": "Home", "href": "/" },
        { "label": "About", "href": "/about-us" },
        { "label": "Gallery", "href": "/gallery" },
        { "label": "Testimonials", "href": "/testimonials" },
        { "label": "Contact", "href": "/contact" },
        { "label": "Book Appointment", "href": "/book" }
      ],
      "icons": { "search": false, "account": true, "wishlist": true, "cart": true, "quote": false }
    }
  }'::jsonb,

  '{
    "variant": "V2",
    "brand": {
      "logoUrl": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd79-d05d-76d2-aaa1-c0acf8035324-logo.png",
      "blurb": "Emilia Duncan is a luxury bridal makeup artist creating timeless, elegant looks for brides across London, Croydon, and beyond."
    },
    "columns": [
      {
        "title": "Services",
        "links": [
          { "label": "Bridal Packages", "href": "/services" },
          { "label": "Bridal Trials", "href": "/services" },
          { "label": "Bridal Party", "href": "/services" },
          { "label": "Editorial", "href": "/services" },
          { "label": "Events & Occasions", "href": "/services" }
        ]
      },
      {
        "title": "Information",
        "links": [
          { "label": "About Emilia", "href": "/about" },
          { "label": "Gallery", "href": "/gallery" },
          { "label": "Testimonials", "href": "/testimonials" },
          { "label": "Bridal FAQ", "href": "/bridal/faq" },
          { "label": "Contact", "href": "/contact" }
        ]
      }
    ],
    "contacts": {
      "title": "Get In Touch",
      "lines": [
        "hello@emiliaduncan.co.uk",
        "Mon – Sat, 9am – 6pm",
        "London & Croydon, UK"
      ]
    },
    "newsletter": {
      "enabled": true,
      "title": "Stay Inspired",
      "description": "Bridal inspiration, tips, and exclusive offers — straight to your inbox.",
      "placeholder": "Your email address",
      "ctaLabel": "Subscribe"
    },
    "social": [
      { "platform": "instagram", "href": "https://www.instagram.com/emiliaduncanmakeup/" },
      { "platform": "facebook", "href": "https://www.facebook.com/emiliaduncanmakeup/" },
      { "platform": "pinterest", "href": "https://www.pinterest.co.uk/emiliaduncan/" }
    ],
    "bottomBar": {
      "leftText": "© {year} Emilia Duncan. All rights reserved.",
      "rightText": "Luxury Bridal Makeup Artist · London & Croydon"
    },
    "whatsapp": {
      "enabled": true,
      "title": "Chat with Emilia",
      "intro": "Hi there! 👋 Interested in bridal makeup? Send a message — I''d love to hear about your wedding day.",
      "note": "I typically reply within a few hours.",
      "agents": [
        {
          "name": "Emilia Duncan",
          "role": "Bridal Makeup Artist",
          "phone": "447700000000",
          "prefill": "Hi Emilia! I''m enquiring about bridal makeup for my wedding."
        }
      ],
      "position": "bottom-right"
    },
    "appFooter": {
      "enabled": true,
      "includeRoutes": ["/", "/collections*", "/pages*", "/products*", "/wishlist*", "/cart*"],
      "excludeRoutes": ["/checkout*"],
      "items": [
        { "type": "shop", "href": "/collections", "onActive": "openFilter" },
        { "type": "category", "href": "/collections" },
        { "type": "wishlist", "href": "/wishlist" },
        { "type": "cart", "href": "/cart", "openDrawer": true },
        { "type": "custom", "label": "Checkout", "action": "checkout", "href": "/checkout", "showOnRoutes": ["/cart*"] }
      ]
    }
  }'::jsonb,

  '{
    "home": {
      "hero": {
        "variant": "V4",
        "image": {
          "src": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019fde26-8dfc-7ce7-af4c-d5adf426c0d2/stores/019fde27-3bb7-72da-97f8-fbbd0cf47118/media/files/tmp/019fde4e-a6a3-7551-9d4b-7754f3d3a89e-Bridal_hero.webp",
          "alt": "Emilia Duncan bridal makeup"
        },
        "content": {
          "eyebrow": "Luxury Bridal Makeup Artist",
          "heading": "Your Most Beautiful Day Begins Here",
          "description": "Timeless, elegant makeup artistry crafted for the modern bride. Covering London, Croydon & beyond.",
          "cta": { "label": "View Bridal Packages", "href": "/services" }
        },
        "bottomStrip": {
          "enabled": true,
          "text": "Bridal Trials Available · London & Croydon · Now Booking 2026",
          "className": "bg-primary text-primary-foreground"
        },
        "layout": {
          "heightClass": "min-h-[85svh]",
          "contentPosition": "right",
          "contentAlign": "center"
        }
      },
      "sections": [
        {
          "type": "localGallery",
          "enabled": true,
          "title": "Real Brides",
          "subtitle": "A glimpse into the moments we''ve had the honour of being part of.",
          "handle": "emiliaduncanmakeup",
          "ctaLabel": "View Full Gallery",
          "ctaHref": "/gallery",
          "maxItems": 9,
          "layout": { "columns": 3, "gap": "4px", "aspectRatio": "1/1" },
          "adminPath": "/admin/gallery",
          "dataPath": "/api/gallery",
          "seed": [
            { "id": "seed-1", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd4e-fab2-7eb5-86e5-fd8d8d1be78e-SnapInsta.to_476600255_17865692520327722_661566850615509507_n.jpg", "type": "image", "caption": "Soft bridal glow ✨" },
            { "id": "seed-v1", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQMrhpaEWPdTjaba4EZs3AmJOxq46iPSNJeYViOaMSSYfP8-VYdBVEGHgtFn76tCv4Y18Z3S_wAN3_hRD-U_dp9CD2T7in7JY2xqg3U.mp4", "type": "video", "caption": "Getting ready ✨" },
            { "id": "seed-2", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd4f-2ce0-7f76-a54e-ca7388ca52b7-SnapInsta.to_605394088_17975886719967737_1528017005512318951_n.jpg", "type": "image", "caption": "Timeless elegance 💄" },
            { "id": "seed-3", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd54-5d8d-7991-9f1c-8270428ad93b-SnapInsta.to_651901757_17918642733122620_3393662507200547370_n.jpg", "type": "image", "caption": "Golden hour glam 🌅" },
            { "id": "seed-4", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd54-45b4-73d5-8283-a1c4d9215e43-SnapInsta.to_627466565_18154028602433071_7486044668596885228_n.jpg", "type": "image", "caption": "Flawless finish 🌸" },
            { "id": "seed-v2", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQNLikbT_3WFoLFspZMYjMXz2R6kGX_T21KU1Vvylp5qTLJ-6pQbSjT5HnjM-peFESajKbN3sERXxx3iCh1d5Gx_ufVgfzD3oE2YteU.mp4", "type": "video", "caption": "Behind the scenes 🎬" },
            { "id": "seed-5", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd5b-b8ae-78c0-b08d-9cd87fb43754-SnapInsta.to_504007657_17953844066967737_1805946092402246050_n.jpg", "type": "image", "caption": "Romantic tones 💕" },
            { "id": "seed-6", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019b40f4-a8f1-7b26-84d0-45069767fa8c/stores/019b40f5-7fce-7d21-b580-8724aa347d2b/media/files/tmp/019dfd5b-a167-7c3d-ba67-5c7b6c9a0bd5-SnapInsta.to_503807551_17953843658967737_2998717515805288933_n.jpg", "type": "image", "caption": "Glowing skin always wins" },
            { "id": "seed-v3", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQPwrWpDEBX5X0-gAXrZRPNowl9F5-WrWH5zXVO4Idbk5dskj0JoNHptVRr6ZKs1206YWRpwYHdXnBAC5jDxJOhxYfX583tUM0aL55c.mp4", "type": "video", "caption": "The final look 👰" },
            { "id": "seed-7", "url": "https://centa-hr.s3.eu-west-3.amazonaws.com/companies/019fde26-8dfc-7ce7-af4c-d5adf426c0d2/stores/019fde27-3bb7-72da-97f8-fbbd0cf47118/media/files/tmp/019fdeb5-6735-7a2c-b3e1-a57b0311c70f-SnapInsta.to_728606782_17931780225327722_2401965609619064550_n.jpg", "type": "image" },
            { "id": "seed-v4", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQP0x4yHd0ViJzb8-GWSWesFonJcfXquaoOl41w5R9e2HFmmZziSdzsc8TWDcyi2g76UjjEfoXyGqqZ1G-zCbkqCPMmBYSEl-opgZsQ.mp4", "type": "video" },
            { "id": "seed-v5", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQOnxkoFr8DROe1QUzMYqbxgL9P9WWc6XI95VSy8HwnU0fe8g-Ii_JNBFbK8spuDTObG_gxvumgl7JZR3iYFjyZhkSBmDDs3lfiY6kw.mp4", "type": "video" },
            { "id": "seed-v6", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQO5966iQti_QgzDtY51ht3uxp_hidWrVuoFRW67oRp3zuPc_MLuFr-SKS8yaBWjU1H_5hhzrBHOEGrpe1I0Edi-0DqiQmISzl3fvoE.mp4", "type": "video" },
            { "id": "seed-v7", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQP_gTW0jxhmEHETWsNOUWtDvaKy64xFrOPOvrqCWWzWOMIdmg-Ngmj7MaGvaCIZFs5Zv9XZwMLus5EiBtXvEppme4Cglw4vCXiW33Q.mp4", "type": "video" },
            { "id": "seed-v8", "url": "https://audio.tooxclusive.com/SnapInsta.to_AQPJhN-vHk04UBjIojTnZOzMDXXEitGidLiGxZ-WZ81o4KuruqzDYIVJccregbKrCj3PHelpef0vwMcfeIC6cEk9GTOt5NK5McTpe7c.mp4", "type": "video" }
          ]
        },
        {
          "type": "pricingCards",
          "enabled": true,
          "eyebrow": "Bridal & Beauty",
          "title": "Services & Pricing",
          "subtitle": "Pricing is less than you think!",
          "ctaLabel": "View All Services",
          "ctaHref": "/services",
          "layout": { "columns": 4 },
          "tiers": [
            {
              "id": "bridal-trial",
              "title": "Bridal Trial",
              "price": "£80",
              "priceSuffix": "/Onwards",
              "features": ["Full consultation", "Soft glam or full glam", "Skin prep & longevity test", "Photos for reference"]
            },
            {
              "id": "bridal-day",
              "title": "Bridal Packages",
              "price": "£180",
              "priceSuffix": "/Onwards",
              "features": ["Full bridal makeup", "Skin prep for all-day wear", "False lashes included", "Touch-up kit"]
            },
            {
              "id": "bridal-party",
              "title": "Bridal Party",
              "price": "£60",
              "priceSuffix": "/person",
              "features": ["Soft or full glam", "Matched to bridal look", "On-location available", "Group booking discounts"]
            },
            {
              "id": "editorial-events",
              "title": "Editorial & Events",
              "price": "£70",
              "priceSuffix": "/Onwards",
              "features": ["Photoshoots & campaigns", "Graduations & birthdays", "Baby showers", "Camera-ready finish"]
            }
          ]
        }
      ],
      "contact": {
        "type": "contact",
        "title": "Get In Touch",
        "subtitle": "With Us",
        "info": {
          "email": ["hello@emiliaduncan.co.uk"],
          "whatsapp": "447700000000",
          "locations": [{ "label": "BASED IN", "address": "Croydon & London, United Kingdom" }],
          "social": [{ "platform": "instagram", "handle": "@emiliaduncanmakeup", "href": "https://www.instagram.com/emiliaduncanmakeup/" }]
        },
        "layout": {
          "variant": "mapCards",
          "mapPosition": "left",
          "map": {
            "embedUrl": "https://www.google.com/maps?q=Croydon,+London,+United+Kingdom&output=embed",
            "title": "Emilia Duncan — Croydon & London"
          }
        }
      }
    },
    "about": {
      "version": 1,
      "seo": {
        "title": "About Emilia Duncan | Luxury Bridal Makeup Artist",
        "description": "Learn about Emilia Duncan — a luxury bridal makeup artist with over a decade of experience creating timeless, elegant looks for brides across London and Croydon."
      },
      "sections": [
        {
          "type": "aboutHero",
          "enabled": true,
          "background": {
            "image": { "src": "/images/about-hero.jpg", "alt": "Emilia Duncan Bridal Makeup Artist", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "title": "About Emilia",
            "description": "A luxury bridal makeup artist with over a decade of experience, dedicated to making every bride feel effortlessly, authentically beautiful on her wedding day."
          },
          "layout": {
            "align": "center",
            "textAlign": "center",
            "heightClass": "min-h-[55svh]",
            "maxWidthClassName": "max-w-3xl"
          }
        },
        {
          "type": "aboutSplit",
          "enabled": true,
          "image": { "src": "/images/emilia-portrait.jpg", "alt": "Emilia Duncan" },
          "content": {
            "title": "A Passion for Bridal Beauty",
            "paragraphs": [
              "Emilia Duncan has spent over ten years perfecting her craft — working with brides across London, Croydon, and beyond to create makeup looks that are timeless, elegant, and completely personal.",
              "Every bride is different, and Emilia believes deeply in celebrating that. From the very first consultation through to the wedding morning itself, her approach is calm, collaborative, and entirely focused on bringing your vision to life.",
              "Whether you''re dreaming of a natural, dewy look or full glamour, Emilia has the expertise and the artistry to make it happen — flawlessly."
            ],
            "cta": { "label": "Enquire About Your Date", "href": "/contact" }
          },
          "layout": { "imagePosition": "left", "align": "left", "backgroundClassName": "bg-background" }
        },
        {
          "type": "aboutValues",
          "enabled": true,
          "title": "The Emilia Duncan Promise",
          "subtitle": "What every bride can expect from day one.",
          "items": [
            { "key": "artistry", "title": "Exceptional Artistry", "description": "Over a decade of experience and continual training means your makeup is always in the most skilled hands." },
            { "key": "personalised", "title": "Completely Personalised", "description": "No two brides are the same. Every look is built around your features, your style, and your wedding vision." },
            { "key": "calm", "title": "A Calm, Enjoyable Experience", "description": "Your wedding morning should be relaxed and joyful. Emilia brings calm professionalism to every appointment." }
          ],
          "layout": { "backgroundClassName": "bg-secondary", "columns": 3 }
        }
      ]
    },
    "contact": {
      "version": 1,
      "seo": {
        "title": "Contact | Emilia Duncan Bridal Makeup Artist",
        "description": "Get in touch with Emilia Duncan to check availability and start planning your bridal makeup."
      },
      "sections": [
        {
          "type": "Hero",
          "enabled": true,
          "background": {
            "image": { "src": "/images/contact-hero.jpg", "alt": "Emilia Duncan bridal makeup", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "eyebrow": "Let''s Talk",
            "title": "Get In Touch",
            "description": "Check availability, ask questions, or start planning your perfect bridal look."
          },
          "layout": {
            "align": "center",
            "textAlign": "center",
            "heightClass": "min-h-[55svh]",
            "maxWidthClassName": "max-w-3xl"
          }
        },
        {
          "type": "contact",
          "title": "Contact Details",
          "info": {
            "email": ["hello@emiliaduncan.co.uk"],
            "locations": [{ "label": "BASED IN", "address": "Croydon & London, United Kingdom" }],
            "social": [{ "platform": "instagram", "handle": "@emiliaduncanmakeup", "href": "https://www.instagram.com/emiliaduncanmakeup/" }]
          },
          "form": {
            "enabled": true,
            "fields": ["name", "email", "phone", "message"],
            "submitLabel": "Send Enquiry",
            "successMessage": "Thank you for getting in touch! Emilia will respond within 48 hours."
          },
          "layout": { "variant": "full", "top": { "columns": 2, "order": ["details", "form"] } }
        }
      ]
    },
    "blog": {
      "version": 1,
      "listVariant": "V1",
      "post": {
        "version": 1,
        "variant": "V1",
        "ui": { "showShare": true, "showCoverImage": true }
      },
      "seo": {
        "title": "Blog | Emilia Duncan",
        "description": "Bridal beauty inspiration, makeup tips, and real wedding stories from Emilia Duncan."
      },
      "sections": [
        { "type": "blog-list", "title": "Bridal Inspiration", "description": "Tips, trends, and real bride stories from Emilia.", "variant": "featured", "showHeroPost": true, "featuredCount": 1 },
        { "type": "blog-list", "title": "All Posts", "variant": "grid", "columns": 3, "showExcerpt": true }
      ]
    },
    "testimonials": {
      "version": 1,
      "seo": {
        "title": "Testimonials | Emilia Duncan Bridal Makeup Artist",
        "description": "Real reviews from Emilia Duncan''s brides and clients — bridal makeup, soft glam, full glam, and event makeup in Croydon & London."
      },
      "sections": [
        {
          "type": "googleReviews",
          "enabled": true,
          "title": "What Our Clients Say",
          "subtitle": "Real reviews from Google — unedited, straight from the people we''ve worked with.",
          "summary": {
            "businessName": "Emilia Duncan Makeup Studio",
            "address": "1 Cliffe Rd, Croydon CR2 6PQ, United Kingdom",
            "averageRating": 4.9,
            "reviewCount": 51,
            "profileUrl": "https://share.google/4R6ZVbiegYfaE7iyT"
          },
          "layout": { "columns": 2 },
          "reviews": [
            { "id": "abiola-b", "author": "Abiola B (BiBi)", "rating": 5, "date": "3 months ago", "isLocalGuide": true, "reviewCount": 9, "quote": "Emilia Duncan is a fantastic makeup artist. She did my makeup for my baby shower, and it lasted beautifully throughout the entire day. From the moment I arrived, she made me feel comfortable, relaxed, and most importantly, beautiful.", "ownerReply": { "date": "2 months ago", "message": "Awwww thank you so much Abiola for kinds words…means a lot to me." } },
            { "id": "izno-jolock", "author": "IzNo Jolock", "rating": 5, "date": "a month ago", "reviewCount": 8, "quote": "Emilia was absolutely incredible on the morning of my wedding. She made me look and feel like a princess, and I couldn''t have asked for a better makeup artist.", "ownerReply": { "date": "a month ago", "message": "Reading this brought on so much emotions…thank you so much for taking the time to write me such a lovely review. You are an amazing woman and it was my pleasure to be part of your big day ❤️" } },
            { "id": "mutondo-kakundu", "author": "Mutondo Kakundu", "rating": 5, "date": "2 months ago", "isLocalGuide": true, "reviewCount": 28, "quote": "I booked a home service with Emelia due to being heavily pregnant for a baby shower makeup and wig install. Emelia was professional and did such an amazing job. She was attentive to my needs throughout the session.", "ownerReply": { "date": "a month ago", "message": "Thank you so much Mutondo. So glad you are happy with your makeup." } },
            { "id": "syreana-hall", "author": "Syreana Hall", "rating": 5, "date": "11 months ago", "reviewCount": 2, "quote": "I can''t recommend Emilia Duncan highly enough! She did the makeup for my 5 bridesmaids and mum (soft glam) and mine (full glam) for my wedding day, and we were all absolutely thrilled with the results. Everyone commented on how beautiful we looked.", "ownerReply": { "date": "7 months ago", "message": "Oh Syreana, your review got me so emotional. Thank you so much for being so kind. It was my honour to be part of your big day." } },
            { "id": "amina-hassan", "author": "Amina Hassan", "rating": 5, "date": "7 months ago", "reviewCount": 1, "quote": "I had a great experience getting my makeup done. The makeup was really well done, exactly what I wanted, and it lasted beautifully. I was very happy with the result and I''ll definitely be booking another session. Highly recommend.", "ownerReply": { "date": "7 months ago", "message": "So glad you loved your makeup. Thanks for coming." } },
            { "id": "alrene-barr", "author": "Alrene Barr", "rating": 5, "date": "a year ago", "reviewCount": 5, "quote": "Emilia Duncan is absolutely amazing! She listened to my vision, matched my skin tone perfectly, and created a flawless look that lasted all day. Professional, talented, and detail-oriented, she made me feel beautiful and confident.", "ownerReply": { "date": "4 months ago", "message": "Thank you so much" } },
            { "id": "sharon-edwards", "author": "Sharon Edwards", "rating": 5, "date": "a year ago", "reviewCount": 9, "quote": "I needed makeup for my sons wedding and booked Emilia Duncan Makeup Studio. Right from the start, the booking process and communication was easy and thorough. On the day, i trusted her expertise and colour suggestion - it paid off.", "ownerReply": { "date": "4 months ago", "message": "Thank you" } },
            { "id": "vimbai-chikoko", "author": "Vimbai Chikoko", "rating": 5, "date": "a year ago", "reviewCount": 9, "quote": "Emilia is amazing. Her knowledge of make up products and different skin types is unmatched. She takes her time with skin prep so her make up stays in place all night. From now on she is my go to person for my photoshoots and events.", "ownerReply": { "date": "a month ago", "message": "Thank you so much for the lovely review Vimbai." } }
          ]
        }
      ]
    },
    "services": {
      "version": 1,
      "seo": {
        "title": "Services & Pricing | Emilia Duncan Bridal Makeup Artist",
        "description": "Explore bridal trials, bridal packages, bridal party makeup, and editorial & event makeup services from Emilia Duncan."
      },
      "sections": [
        {
          "type": "Hero",
          "enabled": true,
          "background": {
            "image": { "src": "/images/services-hero.jpg", "alt": "Emilia Duncan bridal makeup services", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "eyebrow": "Services & Pricing",
            "title": "View Bridal Packages",
            "description": "Bridal trials, full bridal packages, bridal party makeup, and editorial & event looks — pricing is less than you think."
          },
          "layout": {
            "align": "center",
            "textAlign": "center",
            "heightClass": "min-h-[55svh]",
            "maxWidthClassName": "max-w-3xl"
          }
        },
        {
          "type": "pricingCards",
          "enabled": true,
          "eyebrow": "Bridal & Beauty",
          "title": "Services & Pricing",
          "subtitle": "Pricing is less than you think!",
          "ctaLabel": "Enquire Now",
          "ctaHref": "/contact",
          "layout": { "columns": 4 },
          "tiers": [
            {
              "id": "bridal-trial",
              "title": "Bridal Trial",
              "price": "£80",
              "priceSuffix": "/Onwards",
              "features": ["Full consultation", "Soft glam or full glam", "Skin prep & longevity test", "Photos for reference"]
            },
            {
              "id": "bridal-day",
              "title": "Bridal Packages",
              "price": "£180",
              "priceSuffix": "/Onwards",
              "features": ["Full bridal makeup", "Skin prep for all-day wear", "False lashes included", "Touch-up kit"]
            },
            {
              "id": "bridal-party",
              "title": "Bridal Party",
              "price": "£60",
              "priceSuffix": "/person",
              "features": ["Soft or full glam", "Matched to bridal look", "On-location available", "Group booking discounts"]
            },
            {
              "id": "editorial-events",
              "title": "Editorial & Events",
              "price": "£70",
              "priceSuffix": "/Onwards",
              "features": ["Photoshoots & campaigns", "Graduations & birthdays", "Baby showers", "Camera-ready finish"]
            }
          ]
        }
      ]
    }
  }'::jsonb,

  'draft',
  now(),
  now()
);
