import type {
  PipelineStageTrigger,
  PipelineStageType,
} from 'src/infrastructure/drizzle/schema/enum.schema';

export type TemplateStage = {
  name: string;
  type: PipelineStageType;
  followUpDays: number | null;
  followUpOnNeededBy?: boolean;
  trigger?: PipelineStageTrigger | null;
  winProbability: number;
};

export type PipelineTemplate = {
  key: string;
  name: string;
  stages: TemplateStage[];
};

// Every template closes the same way. On hold takes its follow-up from
// the reason, so it has no days of its own.
const ON_HOLD: TemplateStage = {
  name: 'On hold',
  type: 'on_hold',
  followUpDays: null,
  winProbability: 20,
};
const LOST: TemplateStage = {
  name: 'Lost',
  type: 'lost',
  followUpDays: null,
  winProbability: 0,
};
// A deal is won when its order is fulfilled: delivered, installed, done.
const won = (name: string): TemplateStage => ({
  name,
  type: 'won',
  followUpDays: null,
  winProbability: 100,
  trigger: 'order_fulfilled',
});
const open = (
  name: string,
  followUpDays: number,
  winProbability: number,
  extra: Partial<TemplateStage> = {},
): TemplateStage => ({
  name,
  type: 'open',
  followUpDays,
  winProbability,
  ...extra,
});

/**
 * Stages are written in board order: the open stages in the order a deal
 * moves through them, then On hold, Won and Lost. The merchant renames,
 * reorders, adds and removes them afterwards; a template only seeds a
 * store once.
 */
export const PIPELINE_TEMPLATES: PipelineTemplate[] = [
  {
    key: 'general',
    name: 'General',
    stages: [
      open('New', 1, 10),
      open('In discussion', 2, 30),
      open('Quote sent', 3, 50, { trigger: 'quote_sent' }),
      open('Negotiation', 2, 70),
      ON_HOLD,
      won('Won'),
      LOST,
    ],
  },
  {
    key: 'home_furnishings',
    name: 'Home furnishings and interiors',
    stages: [
      open('Enquiry', 1, 10),
      open('Consultation', 2, 25),
      open('Quote sent', 3, 50, { trigger: 'quote_sent' }),
      open('Deciding', 2, 70),
      open('Confirmed', 3, 90, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      ON_HOLD,
      won('Delivered'),
      LOST,
    ],
  },
  {
    key: 'hotel_supplies',
    name: 'Hotel and restaurant supplies',
    stages: [
      open('Enquiry', 1, 10),
      open('Needs assessed', 2, 20),
      open('Samples sent', 5, 35),
      open('Quote sent', 3, 50, { trigger: 'quote_sent' }),
      open('Awaiting approval', 3, 70),
      open('Confirmed', 3, 90, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      ON_HOLD,
      won('Delivered'),
      LOST,
    ],
  },
  {
    key: 'corporate_gifts',
    name: 'Corporate gifts and branded items',
    stages: [
      open('Enquiry', 1, 10),
      open('Brief taken', 2, 20),
      open('Mockup sent', 3, 30),
      open('Mockup approved', 1, 45),
      open('Quote sent', 3, 55, { trigger: 'quote_sent' }),
      open('Awaiting PO', 5, 70),
      open('In production', 3, 90, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      ON_HOLD,
      won('Delivered'),
      LOST,
    ],
  },
  {
    key: 'made_to_order',
    name: 'Made-to-order furniture and building materials',
    stages: [
      open('Enquiry', 1, 10),
      open('Measurement and design', 3, 25),
      open('Quote sent', 3, 50, { trigger: 'quote_sent' }),
      open('Deposit paid', 7, 85, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      open('In production', 7, 95, { followUpOnNeededBy: true }),
      ON_HOLD,
      won('Delivered'),
      LOST,
    ],
  },
  {
    key: 'solar',
    name: 'Solar and installers',
    stages: [
      open('Lead', 1, 10),
      open('Site survey booked', 2, 25, { followUpOnNeededBy: true }),
      open('Survey done', 2, 40),
      open('Quote sent', 3, 55, { trigger: 'quote_sent' }),
      open('Deposit paid', 7, 90, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      ON_HOLD,
      won('Installed'),
      LOST,
    ],
  },
  {
    key: 'events',
    name: 'Events, catering and decor',
    stages: [
      open('Enquiry', 1, 10),
      open('Date held', 2, 30),
      open('Proposal sent', 3, 50, { trigger: 'quote_sent' }),
      open('Deposit paid', 7, 90, {
        followUpOnNeededBy: true,
        trigger: 'deposit_paid',
      }),
      ON_HOLD,
      won('Event done'),
      LOST,
    ],
  },
  {
    key: 'property_cars',
    name: 'Property and cars',
    stages: [
      open('Enquiry', 1, 10),
      open('Viewing booked', 1, 30, { followUpOnNeededBy: true }),
      open('Offer', 2, 60),
      open('Paperwork', 3, 85),
      ON_HOLD,
      won('Closed'),
      LOST,
    ],
  },
];

export const DEFAULT_TEMPLATE_KEY = 'general';

/**
 * The template the picker pre-selects, from the industry chosen at
 * sign-up. Today's list is retail-focused, so most companies land on
 * General; the other keys are here for the industries sign-up will add.
 */
const INDUSTRY_TEMPLATES: Record<string, string> = {
  home: 'home_furnishings',
  furniture: 'made_to_order',
  building_materials: 'made_to_order',
  supplies: 'hotel_supplies',
  wholesale: 'hotel_supplies',
  corporate_gifts: 'corporate_gifts',
  solar: 'solar',
  energy: 'solar',
  events: 'events',
  property: 'property_cars',
  automotive: 'property_cars',
};

export function suggestedTemplateKey(industry: string | null | undefined) {
  if (!industry) return DEFAULT_TEMPLATE_KEY;
  return INDUSTRY_TEMPLATES[industry.toLowerCase()] ?? DEFAULT_TEMPLATE_KEY;
}

export function findTemplate(key: string): PipelineTemplate | undefined {
  return PIPELINE_TEMPLATES.find((t) => t.key === key);
}
