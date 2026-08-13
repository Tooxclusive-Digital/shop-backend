-- ============================================================================
-- Re-sync the existing "lsahome" storefront_themes row
-- (id = 4598e7ae-4ac9-4602-9d9b-dde81ea769a0) with the latest
-- client/src/config/stores/lsahome.json.
--
-- Run this against the DB manually (psql or your DB client). Not executed
-- by any script — review before running.
--
-- What changed since this row was last written:
--   - "Shop by Category" section now has "useLiveCategories": true, so the
--     homepage fetches real storefront categories (via
--     listStorefrontCategories() / GET /api/catalog/categories-storefront)
--     instead of always showing the static demo `items` — those now only
--     serve as a fallback for stores with no categories yet.
--   - Header nav + footer "Shop" column links now point to
--     /collections/hubs/<slug> instead of /collections/<slug> — every one
--     of these top-level categories (Mattress, Bedding, Bath, Fragrances,
--     Decor, Bed Frames) is a parent with real children, so they should
--     route to the hub page (pill row + grouped rails), not the flat
--     single-collection page.
--   - The homepage's "Shop by Room" tile hrefs now point to /rooms/<slug>
--     instead of /collections/<slug> — Rooms got their own dedicated
--     landing page (hero + shop-the-look hotspots + curated sub-sections +
--     styling tip), not a plain collection grid. See
--     client/src/app/(pages)/rooms/[slug]/page.tsx and
--     client/src/themes/lsahome/rooms/.
--
-- IMPORTANT — remember this also requires the one-time cleanup at
-- backend/scratch/lsahome-override-reset-pages.sql (resets the store's
-- storefront_overrides rows to {}) if it hasn't been run yet, since a
-- non-empty override.header/footer would otherwise keep shadowing these
-- updated nav links the same way it shadowed pages.home.sections.
--
-- Remaining theme/header/footer content is unchanged from the original
-- insert; included here in full so this file stays a complete,
-- self-sufficient re-sync script going forward. Whenever lsahome.json
-- changes again, update this file's jsonb blobs to match and re-run.
-- ============================================================================

UPDATE storefront_themes
SET
  theme = '{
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

  header = '{
    "topBar": {
      "enabled": true,
      "slides": [{ "text": "Free shipping on orders over ₦50,000" }]
    },
    "nav": {
      "enabled": true,
      "variant": "V2",
      "items": [
        { "label": "Shop All", "href": "/collections" },
        { "label": "Mattress", "href": "/collections/hubs/mattress" },
        { "label": "Bedding", "href": "/collections/hubs/bedding" },
        { "label": "Bath", "href": "/collections/hubs/bath" },
        { "label": "Fragrances", "href": "/collections/hubs/fragrances" },
        { "label": "Decor", "href": "/collections/hubs/decor" },
        { "label": "Bed Frames", "href": "/collections/hubs/bed-frames" }
      ],
      "icons": {
        "search": true,
        "account": true,
        "cart": true
      }
    }
  }'::jsonb,

  footer = '{
    "brand": {
      "logoUrl": "https://images.unsplash.com/photo-1600585152220-90363fe7e115?w=200&h=60&fit=crop&auto=format",
      "blurb": "Premium bedding, bath linens, and home fragrances crafted with quality materials and elevated design."
    },
    "columns": [
      {
        "title": "Shop",
        "links": [
          { "label": "Mattress", "href": "/collections/hubs/mattress" },
          { "label": "Bedding", "href": "/collections/hubs/bedding" },
          { "label": "Bath", "href": "/collections/hubs/bath" },
          { "label": "Fragrances", "href": "/collections/hubs/fragrances" },
          { "label": "Decor", "href": "/collections/hubs/decor" }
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

  pages = '{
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
              "href": "/rooms/bedroom",
              "image": {
                "src": "https://images.unsplash.com/photo-1615874959474-d609969a20ed?w=600&h=800&fit=crop&auto=format",
                "alt": "Bedroom"
              }
            },
            {
              "id": "bathroom",
              "name": "Bathroom",
              "href": "/rooms/bathroom",
              "image": {
                "src": "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?w=600&h=800&fit=crop&auto=format",
                "alt": "Bathroom"
              }
            },
            {
              "id": "kitchen",
              "name": "Kitchen",
              "href": "/rooms/kitchen",
              "image": {
                "src": "https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=600&h=800&fit=crop&auto=format",
                "alt": "Kitchen"
              }
            },
            {
              "id": "living-room",
              "name": "Living Room",
              "href": "/rooms/living-room",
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

  updated_at = now()

WHERE id = '4598e7ae-4ac9-4602-9d9b-dde81ea769a0'
  AND key = 'lsahome';
