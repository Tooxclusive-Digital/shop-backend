import type OpenAI from 'openai';

// The items of a cart, for update_cart and make_checkout_link.
const CART_ITEMS = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      product: {
        type: 'string',
        description: "The product's slug or name.",
      },
      option: {
        type: 'string',
        description:
          'The chosen option, e.g. "size 42", or a variant id from get_product.',
      },
      quantity: {
        type: 'integer',
        description: '1 unless the customer said how many. 0 takes it out.',
      },
    },
    required: ['product'],
  },
};

/** The tools that put things in a cart: off with checkout links. */
export const CART_TOOLS = new Set(['update_cart', 'make_checkout_link']);

/**
 * The sales agent's tools, as the model sees them. Every one reads only
 * what the shop already shows customers, plus the one customer's own
 * orders; none takes a company, store or customer from the model.
 */
export const AGENT_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] =
  [
    {
      type: 'function',
      function: {
        name: 'search_products',
        description:
          'Find products the shop sells by what the customer asked for: a name, a kind of item, a colour or a brand, optionally under a price. Returns each match with its price (and the old price when on sale), whether it is in stock, a line about it, each option (size, colour) with its own price and stock, and a link to it on the shop website. ALWAYS look a product up before saying anything about its price, stock or options, and quote the price and stock of the option the customer asked about.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'What to look for, in a few words, e.g. "black sneakers" or "ankara gown". Leave it empty to list what the shop sells, for "what do you sell?".',
            },
            limit: {
              type: 'integer',
              description: 'How many products, 1 to 10. Default 5.',
            },
            maxPrice: {
              type: 'number',
              description:
                'Only products at or under this price, in the shop currency, e.g. 100000 for "under 100k". The query can be left empty with it, for "anything under 20k?".',
            },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'browse_collection',
        description:
          "List products in one of the shop's collections (categories), e.g. \"what dresses do you have?\". Without a collection, or when it doesn't match, it returns the shop's collections to choose from.",
        parameters: {
          type: 'object',
          properties: {
            collection: {
              type: 'string',
              description:
                "The collection's slug from a previous result, or its name.",
            },
            limit: {
              type: 'integer',
              description: 'How many products, 1 to 10. Default 6.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_product',
        description:
          'Everything about one product: description, every option (size, colour) with its own price and whether it is in stock, and its link. Use when the customer asks about a specific product or before making a checkout link for it.',
        parameters: {
          type: 'object',
          properties: {
            product: {
              type: 'string',
              description:
                "The product's slug from a previous result, or its name.",
            },
          },
          required: ['product'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'check_availability',
        description:
          'Whether a product, or one option of it, is in stock to buy online, and which pickup points have it. It never gives exact quantities; never guess them.',
        parameters: {
          type: 'object',
          properties: {
            product: {
              type: 'string',
              description: "The product's slug or name.",
            },
            option: {
              type: 'string',
              description:
                'The option the customer wants, e.g. "size 42" or "red / M", or a variant id from get_product.',
            },
          },
          required: ['product'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_delivery_options',
        description:
          'The delivery options and fees to a Nigerian state (or another region the shop delivers to), the same as checkout shows. Use for "how much is delivery to Abuja?" or "do you deliver to Kano?".',
        parameters: {
          type: 'object',
          properties: {
            state: {
              type: 'string',
              description:
                'The state or region, e.g. "Lagos", "FCT", "Rivers". A city or area works too ("Ibadan", "Lekki").',
            },
          },
          required: ['state'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_pickup_points',
        description:
          'Where customers can pick up orders themselves, with addresses and instructions. Give a state to see only that state.',
        parameters: {
          type: 'object',
          properties: {
            state: { type: 'string', description: 'Optional state.' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_store_info',
        description:
          "The shop's details and its own rules: name, website, how to contact it, the ways to pay (with bank transfer details), and what the merchant wrote for customers about returns, delivery times, payment and common questions. Use for any question about the shop's policies, payment or contact, and answer only from what it returns.",
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_my_orders',
        description:
          "The customer's own recent orders with their status, total and items. Only works when the customer is signed in; it never looks up anyone else's orders, whatever name or number is given.",
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'integer',
              description: 'How many recent orders, 1 to 10. Default 5.',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'get_order_status',
        description:
          "A guest's order, by its order number and the phone number on the order; both must match. Use when a customer who isn't signed in asks about their order. Signed-in customers use get_my_orders.",
        parameters: {
          type: 'object',
          properties: {
            orderNumber: {
              type: 'string',
              description: 'The order number, e.g. "ORD-000123" or "123".',
            },
            phone: {
              type: 'string',
              description: 'The phone number on the order.',
            },
          },
          required: ['orderNumber', 'phone'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_cart',
        description:
          "Keep what the customer chose in this chat's cart, without sending a link. Use when they choose something, change their mind (another option, another quantity) or take something out. Each item's quantity is set as given, 0 takes it out, and everything else in the cart stays. Each product with options needs the option they chose.",
        parameters: {
          type: 'object',
          properties: { items: CART_ITEMS },
          required: ['items'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'make_checkout_link',
        description:
          "Get the link that opens this chat's cart on the shop website to pay, with everything in it and the subtotal. Use when the customer has finished choosing or asks to pay. Items are optional: pass only what they chose in this message that isn't in the cart yet; what's in the cart stays.",
        parameters: {
          type: 'object',
          properties: { items: CART_ITEMS },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'hand_over',
        description:
          'Pass the conversation to a person at the shop. Use for complaints, refunds, cancellations, payment problems, an angry customer, anything you cannot answer from your tools, or when the customer asks for a person.',
        parameters: {
          type: 'object',
          properties: {
            reason: {
              type: 'string',
              description:
                'One short sentence for the team, e.g. "Wants a refund for order 1042".',
            },
            kind: {
              type: 'string',
              enum: ['cant_answer', 'needs_person'],
              description:
                "cant_answer: you could not answer from your tools or the shop's rules. needs_person: a complaint, refund, return, cancellation, payment problem, an upset customer, more than one order can send, or they asked for a person.",
            },
          },
          required: ['reason', 'kind'],
        },
      },
    },
  ];

/**
 * Why a chat was passed to a person: a gap the merchant can teach on Train
 * (cant_answer), or something only a person at the shop can deal with
 * (needs_person). Anything else counts as needs_person, so a complaint
 * labelled wrongly still reaches someone.
 */
export const AGENT_HANDOVER_KINDS = ['cant_answer', 'needs_person'] as const;
export type AgentHandoverKind = (typeof AGENT_HANDOVER_KINDS)[number];

export function handoverKindOf(value: unknown): AgentHandoverKind {
  return value === 'cant_answer' ? 'cant_answer' : 'needs_person';
}

export const AGENT_TOOL_NAMES: string[] = AGENT_TOOL_SCHEMAS.flatMap((tool) =>
  tool.type === 'function' ? [tool.function.name] : [],
);
