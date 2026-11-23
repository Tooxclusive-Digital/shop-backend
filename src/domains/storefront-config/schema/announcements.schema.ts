import { z } from 'zod';

/**
 * Storefront announcements (workspace/docs/storefront-announcements/plan.md):
 * a merchant's offer popups, email sign-up popups and top bar messages, each
 * with optional dates. They live in the store's override as
 * `ui.announcements`, so they're drafted, previewed and published with the
 * rest of the storefront. The storefront decides what's live from the dates.
 *
 * The customiser autosaves as the merchant types, so the words are all
 * optional here: a half-written announcement has to save. The storefront
 * skips one that's missing what it needs (an offer with no title, a bar
 * with no message). Shapes and types are strict.
 */
export const ANNOUNCEMENT_KINDS = ['offer', 'emails', 'bar'] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];

export const ANNOUNCEMENT_PAGES = ['all', 'home', 'collections'] as const;

/** Storefront events an announcement sends, with its id in meta. */
export const ANNOUNCEMENT_EVENTS = {
  view: 'announcement_view',
  click: 'announcement_click',
  copy: 'announcement_code_copy',
} as const;

export const MAX_ANNOUNCEMENTS = 50;

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), { message: 'Not a date' });

export const AnnouncementSchema = z
  .object({
    id: z.string().uuid(),
    kind: z.enum(ANNOUNCEMENT_KINDS),
    /** Off pauses it without losing it. */
    enabled: z.boolean(),

    title: z.string().max(120).optional(),
    /** The popup's text, or the bar's line. */
    message: z.string().max(400).optional(),
    image: z
      .object({ src: z.string().min(1), alt: z.string().max(200).optional() })
      .strict()
      .optional(),
    /** The popup's button, or the bar's link. */
    button: z
      .object({
        label: z.string().max(40),
        href: z.string().max(500),
      })
      .strict()
      .optional(),
    /** Offers only: a code the shopper can copy. */
    discountCode: z
      .object({ id: z.string().uuid(), code: z.string().min(1).max(64) })
      .strict()
      .optional(),

    startsAt: isoDate.nullish(),
    endsAt: isoDate.nullish(),

    pages: z.enum(ANNOUNCEMENT_PAGES).optional(),
    /** Collection handles, when `pages` is "collections". */
    collections: z.array(z.string().min(1).max(200)).max(50).optional(),

    createdAt: isoDate,
  })
  .strict();

export type Announcement = z.infer<typeof AnnouncementSchema>;

export const AnnouncementsSchema = z
  .array(AnnouncementSchema)
  .max(MAX_ANNOUNCEMENTS)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((a, i) => {
      if (seen.has(a.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, 'id'],
          message: 'Two announcements share an id',
        });
      }
      seen.add(a.id);
    });
  });
