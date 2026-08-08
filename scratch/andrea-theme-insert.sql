-- ============================================================================
-- Add "andrea" as a global storefront theme preset (beauty/bridal industry).
--
-- Run this against production manually (psql or your DB client). Not
-- executed by any script — review before running.
--
-- Modeled on the client's src/config/stores/default.json (the generic
-- fallback modave/venam draw from): full placeholder content (nav, footer,
-- hero, about, contact, services) so a brand-new andrea store doesn't
-- render with blank sections, just andrea's own styling/variants (V3 nav,
-- localGallery, pricingCards) instead of modave's. Emilia Duncan's actual
-- content (name, logo, real images, reviews, pricing) still belongs in HER
-- store's storefront_overrides row — see emilia-andrea-override.sql.
-- ============================================================================

INSERT INTO storefront_themes (
  id, company_id, key, version,
  theme, ui, seo, header, footer, pages,
  display_name, description, preview_image_url,
  is_premium, show_in_gallery, is_active,
  created_at, updated_at
)
VALUES (
  gen_random_uuid(),
  NULL,                    -- global preset
  'andrea',
  1,

  -- theme: beauty/bridal styling
  '{
    "assets": {
      "logoUrl": "https://placehold.co/240x80?text=Logo"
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

  -- ui: same shape as default.json + andrea-flavored product/detail defaults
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
    },
    "headerMenu": { "blog": false, "about": true, "contact": true }
  }'::jsonb,

  -- seo: generic placeholder, same posture as default.json
  '{
    "title": "Official Website",
    "description": "Bridal and beauty artistry designed around you — book a consultation today.",
    "siteName": "Online Store",
    "canonicalBaseUrl": "https://example.com",
    "favicon": { "svg": "", "png": "", "ico": "", "appleTouch": "" },
    "ogImage": { "url": "/images/og.jpg", "alt": "Bridal & Beauty" }
  }'::jsonb,

  -- header: andrea''s V3 pill nav with a real default item set
  '{
    "topBar": { "enabled": false },
    "nav": {
      "enabled": true,
      "variant": "V3",
      "items": [
        { "label": "Home", "href": "/" },
        { "label": "About", "href": "/about-us" },
        { "label": "Gallery", "href": "/gallery" },
        { "label": "Services", "href": "/services" },
        { "label": "Testimonials", "href": "/testimonials" },
        { "label": "Contact", "href": "/contact" },
        { "label": "Book Appointment", "href": "/book" }
      ],
      "icons": { "search": false, "account": true, "wishlist": true, "cart": true, "quote": false }
    }
  }'::jsonb,

  -- footer: placeholder content in the same shape as default.json''s footer
  '{
    "brand": {
      "logoUrl": "https://placehold.co/240x80?text=Logo",
      "blurb": "A bridal and beauty studio creating timeless, personalised looks for every occasion."
    },
    "columns": [
      {
        "title": "Services",
        "links": [
          { "label": "Bridal Packages", "href": "/services" },
          { "label": "Bridal Trials", "href": "/services" },
          { "label": "Bridal Party", "href": "/services" },
          { "label": "Editorial", "href": "/services" }
        ]
      },
      {
        "title": "Information",
        "links": [
          { "label": "About", "href": "/about-us" },
          { "label": "Gallery", "href": "/gallery" },
          { "label": "Testimonials", "href": "/testimonials" },
          { "label": "Contact", "href": "/contact" }
        ]
      }
    ],
    "contacts": {
      "title": "Get In Touch",
      "lines": ["info@example.com", "Mon – Sat, 9am – 6pm"]
    },
    "newsletter": {
      "enabled": true,
      "title": "Stay Inspired",
      "description": "Beauty inspiration, tips, and exclusive offers — straight to your inbox.",
      "placeholder": "Your email address",
      "ctaLabel": "Subscribe"
    },
    "social": [
      { "platform": "instagram", "href": "" },
      { "platform": "facebook", "href": "" },
      { "platform": "pinterest", "href": "" }
    ],
    "bottomBar": {
      "leftText": "© {year} Theme Powered by Centa",
      "payments": {
        "enabled": true,
        "methods": { "visa": true, "mastercard": true, "bank_transfer": true }
      }
    },
    "whatsapp": {
      "enabled": true,
      "title": "Chat with us",
      "intro": "Hi there! 👋 Interested in booking? Send a message — we''d love to hear from you.",
      "note": "We typically reply within a few hours.",
      "agents": [
        { "name": "Studio", "role": "Bookings", "phone": "2348000000000", "prefill": "Hi! I''m enquiring about a booking." }
      ],
      "position": "bottom-right"
    }
  }'::jsonb,

  -- pages: placeholder hero/localGallery/pricingCards/about/contact/services
  -- so a fresh andrea store renders a complete site immediately
  '{
    "home": {
      "hero": {
        "enabled": true,
        "variant": "V4",
        "image": {
          "src": "https://placehold.co/1600x900?text=Hero+Image",
          "alt": "Bridal makeup hero"
        },
        "content": {
          "eyebrow": "Bridal & Beauty Artistry",
          "heading": "Your Most Beautiful Day Begins Here",
          "description": "Timeless, elegant makeup artistry crafted around you.",
          "cta": { "label": "View Services", "href": "/services" }
        },
        "bottomStrip": {
          "enabled": true,
          "text": "Now Booking · Enquire Today",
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
          "title": "Real Moments",
          "subtitle": "A glimpse into the moments we''ve had the honour of being part of.",
          "ctaLabel": "View Full Gallery",
          "ctaHref": "/gallery",
          "maxItems": 9,
          "layout": { "columns": 3, "gap": "4px", "aspectRatio": "1/1" },
          "seed": []
        },
        {
          "type": "pricingCards",
          "enabled": true,
          "eyebrow": "Services",
          "title": "Services & Pricing",
          "subtitle": "Pricing is less than you think!",
          "ctaLabel": "View All Services",
          "ctaHref": "/services",
          "layout": { "columns": 3 },
          "tiers": [
            {
              "id": "trial",
              "title": "Trial",
              "price": "£0",
              "priceSuffix": "/Onwards",
              "features": ["Full consultation", "Look of your choice", "Photos for reference"]
            },
            {
              "id": "package",
              "title": "Full Package",
              "price": "£0",
              "priceSuffix": "/Onwards",
              "features": ["Full application", "Longevity prep", "Touch-up kit"]
            },
            {
              "id": "group",
              "title": "Group Booking",
              "price": "£0",
              "priceSuffix": "/person",
              "features": ["Matched looks", "On-location available", "Group discounts"]
            }
          ]
        }
      ],
      "contact": {
        "type": "contact",
        "title": "Get In Touch",
        "subtitle": "With Us",
        "info": {
          "email": ["info@example.com"],
          "locations": [{ "label": "BASED IN", "address": "Your City, Country" }],
          "social": [{ "platform": "instagram", "handle": "@yourhandle", "href": "" }]
        },
        "layout": {
          "variant": "mapCards",
          "mapPosition": "left",
          "map": { "embedUrl": "https://www.google.com/maps?output=embed", "title": "Studio Location" }
        }
      }
    },
    "about": {
      "version": 1,
      "seo": {
        "title": "About Us",
        "description": "Learn more about our approach, values, and commitment to delivering beautiful, personalised results."
      },
      "sections": [
        {
          "type": "aboutHero",
          "enabled": true,
          "background": {
            "image": { "src": "https://placehold.co/1600x900?text=About", "alt": "About", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "title": "About Us",
            "description": "A team dedicated to making every client feel effortlessly, authentically beautiful."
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
          "image": { "src": "https://placehold.co/1200x900", "alt": "Our studio" },
          "content": {
            "title": "A Passion For Beauty",
            "paragraphs": [
              "We''ve spent years perfecting our craft — working with clients to create looks that are timeless, elegant, and completely personal.",
              "Every client is different, and we believe deeply in celebrating that. From the very first consultation through to the big day itself, our approach is calm, collaborative, and entirely focused on bringing your vision to life."
            ],
            "cta": { "label": "Get in Touch", "href": "/contact" }
          },
          "layout": {
            "imagePosition": "left",
            "align": "left",
            "backgroundClassName": "bg-background"
          }
        }
      ]
    },
    "contact": {
      "version": 1,
      "seo": {
        "title": "Contact Us",
        "description": "Get in touch to check availability and start planning."
      },
      "sections": [
        {
          "type": "Hero",
          "enabled": true,
          "background": {
            "image": { "src": "https://placehold.co/1600x900?text=Contact", "alt": "Contact", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "eyebrow": "Let''s Talk",
            "title": "Get In Touch",
            "description": "Check availability, ask questions, or start planning."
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
            "email": ["info@example.com"],
            "locations": [{ "label": "BASED IN", "address": "Your City, Country" }],
            "social": [{ "platform": "instagram", "handle": "@yourhandle", "href": "" }]
          },
          "form": {
            "enabled": true,
            "fields": ["name", "email", "phone", "message"],
            "submitLabel": "Send Enquiry",
            "successMessage": "Thank you for getting in touch! We''ll respond within 48 hours."
          },
          "layout": {
            "variant": "full",
            "top": { "columns": 2, "order": ["details", "form"] },
            "map": {
              "enabled": true,
              "embedUrl": "https://www.google.com/maps?output=embed",
              "heightClassName": "h-[360px]",
              "title": "Our Location"
            }
          }
        }
      ]
    },
    "testimonials": {
      "version": 1,
      "seo": {
        "title": "Testimonials",
        "description": "Real reviews from our clients."
      },
      "sections": [
        {
          "type": "googleReviews",
          "enabled": true,
          "title": "What Our Clients Say",
          "subtitle": "Real reviews from Google — unedited, straight from the people we''ve worked with.",
          "summary": {
            "businessName": "",
            "address": "",
            "averageRating": 5,
            "reviewCount": 0,
            "profileUrl": ""
          },
          "layout": { "columns": 2 },
          "reviews": []
        }
      ]
    },
    "services": {
      "version": 1,
      "seo": {
        "title": "Services & Pricing",
        "description": "Explore our services and pricing."
      },
      "sections": [
        {
          "type": "Hero",
          "enabled": true,
          "background": {
            "image": { "src": "https://placehold.co/1600x900?text=Services", "alt": "Services", "overlayClassName": "bg-black/45" }
          },
          "content": {
            "eyebrow": "Services & Pricing",
            "title": "View Our Services",
            "description": "Pricing is less than you think."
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
          "eyebrow": "Services",
          "title": "Services & Pricing",
          "subtitle": "Pricing is less than you think!",
          "ctaLabel": "Enquire Now",
          "ctaHref": "/contact",
          "layout": { "columns": 3 },
          "tiers": [
            {
              "id": "trial",
              "title": "Trial",
              "price": "£0",
              "priceSuffix": "/Onwards",
              "features": ["Full consultation", "Look of your choice", "Photos for reference"]
            },
            {
              "id": "package",
              "title": "Full Package",
              "price": "£0",
              "priceSuffix": "/Onwards",
              "features": ["Full application", "Longevity prep", "Touch-up kit"]
            },
            {
              "id": "group",
              "title": "Group Booking",
              "price": "£0",
              "priceSuffix": "/person",
              "features": ["Matched looks", "On-location available", "Group discounts"]
            }
          ]
        }
      ]
    }
  }'::jsonb,

  'Andrea',
  'Beauty & bridal makeup theme — pill buttons, diagonal-corner nav, Instagram-style local gallery, services page, Google reviews page.',
  NULL,

  false,                    -- is_premium
  true,                     -- show_in_gallery (general-purpose, like modave/venam)
  true,                     -- is_active

  now(), now()
);
