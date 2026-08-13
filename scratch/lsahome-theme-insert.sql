-- ============================================================================
-- Add "lsahome" as a storefront theme preset (bed/bath/home essentials
-- brand), built as a one-off custom theme for the LSA Home store —
-- company_id is still NULL (global row, same as andrea/venam) but
-- show_in_gallery=false keeps it out of the general theme picker for
-- other merchants, matching the pattern already used for serene and
-- greysteed's custom builds. LSA Home's own store still resolves this
-- theme fine via the theme_id on its storefront_overrides row.
--
-- Run this against the DB manually (psql or your DB client). Not executed
-- by any script — review before running.
--
-- Content here is copied 1:1 from client/src/config/stores/lsahome.json,
-- the theme's local-preview preset used during development. Whenever that
-- JSON file is updated, re-sync this insert (or write a follow-up UPDATE
-- against storefront_themes WHERE key='lsahome' AND company_id IS NULL)
-- so the live/global theme stays in step with what's been designed.
--
-- Re-synced to add "useLiveCategories": true on the homepage's "Shop by
-- Category" section — that section now fetches real storefront categories
-- (via listStorefrontCategories()/GET /api/catalog/categories-storefront)
-- instead of always rendering the static demo `items` below, which only
-- serve as a fallback when the store has no categories yet.
--
-- Logo/some imagery reference LSA Home's real hosted assets and Unsplash
-- placeholders respectively — see lsahome.json for provenance notes.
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
  'lsahome',
  1,

  -- theme: colors/fonts/logo
  '{
    "assets": {
      "logoUrl": "https://lsahome.co/cdn/shop/files/LSA-final-logo_light_green_transparent.png?v=1717590899&width=180"
    },
    "mode": { "default": "light", "strategy": "class", "darkClass": "dark" },
    "fonts": {
      "sans": "Open Sans, ui-sans-serif, system-ui, sans-serif",
      "heading": "Fraunces, Georgia, ui-serif, serif",
      "mono": "Open Sans, ui-sans-serif, system-ui, sans-serif"
    },
    "colors": {
      "light": {
        "background": "oklch(1 0 0)",
        "foreground": "oklch(0.272 0.046 164.3)",
        "primary": "oklch(0.272 0.046 164.3)",
        "primaryForeground": "oklch(1 0 0)",
        "secondary": "oklch(0.526 0.028 159.9)",
        "secondaryForeground": "oklch(1 0 0)"
      }
    }
  }'::jsonb,

  -- ui: not customized yet — defaults
  '{}'::jsonb,

  -- seo: not customized yet
  '{}'::jsonb,

  -- header
  '{
    "topBar": {
      "enabled": true,
      "slides": [{ "text": "Free shipping on orders over ₦50,000" }]
    },
    "nav": {
      "enabled": true,
      "variant": "V2",
      "items": [
        { "label": "Shop All", "href": "/collections" },
        { "label": "Mattress", "href": "/collections/mattress" },
        { "label": "Bedding", "href": "/collections/bedding" },
        { "label": "Bath", "href": "/collections/bath" },
        { "label": "Fragrances", "href": "/collections/fragrances" },
        { "label": "Decor", "href": "/collections/decor" },
        { "label": "Bed Frames", "href": "/collections/bed-frames" }
      ],
      "icons": {
        "search": true,
        "account": true,
        "cart": true
      }
    }
  }'::jsonb,

  -- footer
  '{
    "brand": {
      "logoUrl": "https://images.unsplash.com/photo-1600585152220-90363fe7e115?w=200&h=60&fit=crop&auto=format",
      "blurb": "Premium bedding, bath linens, and home fragrances crafted with quality materials and elevated design."
    },
    "columns": [
      {
        "title": "Shop",
        "links": [
          { "label": "Mattress", "href": "/collections/mattress" },
          { "label": "Bedding", "href": "/collections/bedding" },
          { "label": "Bath", "href": "/collections/bath" },
          { "label": "Fragrances", "href": "/collections/fragrances" },
          { "label": "Decor", "href": "/collections/decor" }
        ]
      },
      {
        "title": "Customer Service",
        "links": [
          { "label": "Contact Us", "href": "/contact" },
          { "label": "Shipping & Returns", "href": "/shipping-returns" },
          { "label": "FAQ", "href": "/faq" }
        ]
      },
      {
        "title": "Company",
        "links": [
          { "label": "About Us", "href": "/about" },
          { "label": "Blog", "href": "/blog" },
          { "label": "Fabric Guide", "href": "/fabric-guide" }
        ]
      }
    ],
    "contacts": {
      "title": "Our Locations",
      "lines": [
        "Lekki, Lagos — +234 800 000 0001",
        "Wuse 2, Abuja — +234 800 000 0002"
      ]
    },
    "newsletter": {
      "enabled": true,
      "title": "Join Our List",
      "description": "New arrivals, fabric guides, and offers — straight to your inbox.",
      "placeholder": "Email address",
      "ctaLabel": "Subscribe"
    },
    "social": [
      { "platform": "instagram", "href": "https://instagram.com/lsahome" },
      { "platform": "facebook", "href": "https://facebook.com/lsahome" },
      { "platform": "twitter", "href": "https://twitter.com/lsahome" }
    ],
    "bottomBar": {
      "leftText": "© {year} LSA Home. All rights reserved."
    }
  }'::jsonb,

  -- pages: home (hero + sections)
  '{
    "home": {
      "hero": {
        "variant": "V5",
        "enabled": true,
        "image": {
          "src": "https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=1600&h=900&fit=crop&auto=format",
          "alt": "Premium bedroom styled with linen bedding"
        },
        "images": [
          {
            "src": "https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=1600&h=900&fit=crop&auto=format",
            "alt": "Premium bedroom styled with linen bedding"
          },
          {
            "src": "https://images.unsplash.com/photo-1618220179428-22790b461013?w=1600&h=900&fit=crop&auto=format",
            "alt": "Cozy living space styled with home essentials"
          },
          {
            "src": "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=1600&h=900&fit=crop&auto=format",
            "alt": "Bedroom with premium mattress and bedding"
          }
        ],
        "overlay": {
          "className": "bg-gradient-to-b from-black/30 via-black/15 to-black/40"
        },
        "content": {
          "eyebrow": "Made for comfort. Made for you.",
          "heading": "Premium Home Essentials",
          "description": "Discover bed and bath furnishings, mattresses, pillows, and home fragrances crafted with care.",
          "cta": { "label": "Shop Now", "href": "/collections" }
        },
        "layout": {
          "heightClass": "h-[600px] md:h-[850px]",
          "align": "left"
        }
      },
      "sections": [
        {
          "type": "categoryBrowserSection",
          "enabled": true,
          "eyebrow": "Explore",
          "title": "Shop by Category",
          "ctaLabel": "Explore All",
          "ctaHref": "/collections",
          "useLiveCategories": true,
          "items": [
            {
              "id": "mattress",
              "name": "Mattress",
              "href": "/collections/mattress",
              "image": {
                "src": "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=600&h=800&fit=crop&auto=format",
                "alt": "Mattress"
              }
            },
            {
              "id": "bedding",
              "name": "Bedding",
              "href": "/collections/bedding",
              "image": {
                "src": "https://images.unsplash.com/photo-1616627561950-9f746e330187?w=600&h=800&fit=crop&auto=format",
                "alt": "Bedding"
              }
            },
            {
              "id": "bath",
              "name": "Bath",
              "href": "/collections/bath",
              "image": {
                "src": "https://images.unsplash.com/photo-1620626011761-996317b8d101?w=600&h=800&fit=crop&auto=format",
                "alt": "Bath linens"
              }
            },
            {
              "id": "fragrances",
              "name": "Fragrances",
              "href": "/collections/fragrances",
              "image": {
                "src": "https://images.unsplash.com/photo-1587017539504-67cfbddac569?w=600&h=800&fit=crop&auto=format",
                "alt": "Home fragrances"
              }
            },
            {
              "id": "decor",
              "name": "Decor",
              "href": "/collections/decor",
              "image": {
                "src": "https://images.unsplash.com/photo-1615529182904-14819c35db37?w=600&h=800&fit=crop&auto=format",
                "alt": "Home decor"
              }
            },
            {
              "id": "bed-frames",
              "name": "Bed Frames",
              "href": "/collections/bed-frames",
              "image": {
                "src": "https://images.unsplash.com/photo-1505693314120-0d443867891c?w=600&h=800&fit=crop&auto=format",
                "alt": "Bed frames"
              }
            }
          ]
        },
        {
          "type": "bestSellersProducts",
          "enabled": true,
          "title": "Bestsellers",
          "subtitle": "Loved by our customers, again and again.",
          "limit": 8,
          "windowDays": 30
        },
        {
          "type": "categoryBrowserSection",
          "enabled": true,
          "eyebrow": "Curated for Every Space",
          "title": "Shop by Room",
          "layout": { "columns": 3 },
          "items": [
            {
              "id": "bedroom",
              "name": "Bedroom",
              "href": "/collections/bedroom",
              "image": {
                "src": "https://images.unsplash.com/photo-1615874959474-d609969a20ed?w=600&h=800&fit=crop&auto=format",
                "alt": "Bedroom"
              }
            },
            {
              "id": "bathroom",
              "name": "Bathroom",
              "href": "/collections/bathroom",
              "image": {
                "src": "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=600&h=800&fit=crop&auto=format",
                "alt": "Bathroom"
              }
            },
            {
              "id": "kitchen",
              "name": "Kitchen",
              "href": "/collections/kitchen",
              "image": {
                "src": "https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=600&h=800&fit=crop&auto=format",
                "alt": "Kitchen"
              }
            },
            {
              "id": "living-room",
              "name": "Living Room",
              "href": "/collections/living-room",
              "image": {
                "src": "https://images.unsplash.com/photo-1567016432779-094069958ea5?w=600&h=800&fit=crop&auto=format",
                "alt": "Living room"
              }
            }
          ]
        },
        {
          "type": "colorSwatchSection",
          "enabled": true,
          "eyebrow": "Curated Palettes",
          "title": "Shop by Color",
          "subtitle": "Explore soft neutrals and rich tones to find the palette that suits your space.",
          "items": [
            {
              "id": "white",
              "name": "White",
              "hex": "#FAFAF7",
              "href": "/shop/color/white",
              "image": {
                "src": "https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=500&h=500&fit=crop&auto=format",
                "alt": "White bedding"
              }
            },
            {
              "id": "beige",
              "name": "Beige",
              "hex": "#D8C9AE",
              "href": "/shop/color/beige",
              "image": {
                "src": "https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=500&h=500&fit=crop&auto=format",
                "alt": "Beige bedding"
              }
            },
            {
              "id": "blue",
              "name": "Blue",
              "hex": "#6E8CA0",
              "href": "/shop/color/blue",
              "image": {
                "src": "https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=500&h=500&fit=crop&auto=format",
                "alt": "Blue bedding"
              }
            },
            {
              "id": "sage",
              "name": "Sage",
              "hex": "#8A9A7E",
              "href": "/shop/color/sage",
              "image": {
                "src": "https://images.unsplash.com/photo-1616486788371-62d930495c44?w=500&h=500&fit=crop&auto=format",
                "alt": "Sage bedding"
              }
            },
            {
              "id": "charcoal-grey",
              "name": "Charcoal Grey",
              "hex": "#4A4A48",
              "href": "/shop/color/charcoal-grey",
              "image": {
                "src": "https://images.unsplash.com/photo-1600121848594-d8644e57abab?w=500&h=500&fit=crop&auto=format",
                "alt": "Charcoal grey bedding"
              }
            },
            {
              "id": "blush",
              "name": "Blush",
              "hex": "#E3C4C0",
              "href": "/shop/color/blush",
              "image": {
                "src": "https://images.unsplash.com/photo-1616627561950-9f746e330187?w=500&h=500&fit=crop&auto=format",
                "alt": "Blush bedding"
              }
            }
          ]
        },
        {
          "type": "editorialStorySection",
          "enabled": true,
          "image": {
            "src": "https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=1600&h=1000&fit=crop&auto=format",
            "alt": "Cozy living room styled with home essentials"
          },
          "overlay": { "className": "bg-black/30" },
          "content": {
            "eyebrow": "Our Philosophy",
            "title": "Home Happens Here",
            "paragraph": "We believe a home should feel as good as it looks — thoughtfully sourced materials, honest craftsmanship, and pieces built to be lived in.",
            "cta": { "label": "Our Story", "href": "/about" }
          },
          "layout": {
            "heightClass": "h-[500px] md:h-[700px]",
            "align": "left"
          }
        },
        {
          "type": "trustPressSection",
          "enabled": true,
          "title": "What People Say",
          "reviews": [
            {
              "id": "amara-o",
              "name": "Amara O.",
              "quote": "The sheets are unbelievably soft — worth every naira. My whole bedroom feels like a hotel suite now.",
              "rating": 5,
              "date": "March 2026",
              "verified": true
            },
            {
              "id": "james-k",
              "name": "James K.",
              "quote": "Fast delivery and the quality exceeded my expectations. Will definitely be ordering again.",
              "rating": 5,
              "date": "February 2026",
              "verified": true
            },
            {
              "id": "fatima-b",
              "name": "Fatima B.",
              "quote": "Beautiful packaging, beautiful product. The fabric guide helped me pick exactly what I needed.",
              "rating": 4,
              "date": "January 2026",
              "verified": true
            }
          ],
          "press": {
            "logos": [
              { "id": "vogue", "label": "VOGUE" },
              { "id": "elle-decor", "label": "ELLE DECOR" },
              { "id": "architectural-digest", "label": "ARCHITECTURAL DIGEST" },
              { "id": "living", "label": "LIVING" }
            ],
            "pullQuote": "LSA Home is redefining what it means to shop for the bedroom — quality, comfort, and design in equal measure.",
            "pullQuoteAttribution": "Home & Design Nigeria, 2026"
          },
          "stat": {
            "ratingValue": "4.9",
            "reviewCountLabel": "from 1,200+ reviews",
            "caption": "Trusted by homes across Nigeria"
          }
        },
        {
          "type": "fabricGuideTeaserSection",
          "enabled": true,
          "image": {
            "src": "https://images.unsplash.com/photo-1600369672770-985fd30004eb?w=1200&h=900&fit=crop&auto=format",
            "alt": "Flat-lay of fabric swatches"
          },
          "content": {
            "eyebrow": "Editorial Guide",
            "title": "Find Your Perfect Fabric",
            "paragraph": "From cool Egyptian cotton to breathable Belgian linen — our guide walks you through every option so you can choose with confidence.",
            "checklist": [
              "Compare cotton, linen, sateen & percale",
              "Understand thread count vs. weave quality",
              "Find the right feel for your climate",
              "Care instructions for every fabric type"
            ],
            "cta": { "label": "Read the Guide", "href": "/fabric-guide" }
          },
          "layout": {
            "imagePosition": "left",
            "backgroundClassName": "bg-primary text-primary-foreground"
          }
        },
        {
          "type": "blogTeaserSection",
          "enabled": true,
          "eyebrow": "Journal",
          "title": "From Our Blog",
          "ctaLabel": "View All",
          "ctaHref": "/blog",
          "items": [
            {
              "id": "bed-size-guide",
              "title": "Choosing the Right Bed Size for Your Space",
              "excerpt": "A practical guide to matching your bed frame and bedding to the room you have.",
              "category": "Guides",
              "date": "March 2026",
              "href": "/blog/choosing-the-right-bed-size",
              "image": {
                "src": "https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=800&h=600&fit=crop&auto=format",
                "alt": "Bedroom with bed frame"
              }
            },
            {
              "id": "sleep-better",
              "title": "Sleep Better, Live Better",
              "excerpt": "Small changes to your bedding routine that make a real difference to your rest.",
              "category": "Wellness",
              "date": "February 2026",
              "href": "/blog/sleep-better-live-better",
              "image": {
                "src": "https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=800&h=600&fit=crop&auto=format",
                "alt": "Person sleeping peacefully"
              }
            },
            {
              "id": "love-your-space",
              "title": "Love Your Space: A Styling Primer",
              "excerpt": "Layer textures, colors, and scents to make any room feel like home.",
              "category": "Styling",
              "date": "January 2026",
              "href": "/blog/love-your-space",
              "image": {
                "src": "https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=800&h=600&fit=crop&auto=format",
                "alt": "Styled living room"
              }
            }
          ]
        }
      ]
    }
  }'::jsonb,

  'LSA Home',
  'Premium bed, bath, and home essentials theme — warm neutrals, editorial serif headings, and a curated shop-by-category/room/color homepage layout.',
  NULL,                    -- preview_image_url: no gallery screenshot yet
  false,                   -- is_premium
  false,                   -- show_in_gallery: matches serene/greysteed's
                           -- pattern — a one-off custom build for LSA Home,
                           -- not a pickable option in the general theme
                           -- gallery for other merchants. LSA Home's own
                           -- store still resolves it fine via the theme_id
                           -- on its storefront_overrides row.
  true,                    -- is_active

  now(),
  now()
)
ON CONFLICT (key) WHERE company_id IS NULL
DO UPDATE SET
  theme = EXCLUDED.theme,
  ui = EXCLUDED.ui,
  seo = EXCLUDED.seo,
  header = EXCLUDED.header,
  footer = EXCLUDED.footer,
  pages = EXCLUDED.pages,
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description,
  updated_at = now();
