import { StorefrontOverridesV1Schema } from '../schema/storefront-override.schema';

/**
 * The admin's page editors resend the store's resolved pages on every save,
 * so whatever the base itself contains has to pass.
 */
describe('StorefrontOverridesV1Schema', () => {
  it("accepts the default base's empty bottom strip on a Contact save", () => {
    const res = StorefrontOverridesV1Schema.safeParse({
      pages: {
        home: {
          hero: {
            bottomStrip: { enabled: false, text: null, className: null },
          },
        },
        contact: { version: 1, sections: [{ type: 'contact' }] },
      },
    });

    expect(res.success).toBe(true);
  });

  it('still refuses a bottom strip text that is not text', () => {
    const res = StorefrontOverridesV1Schema.safeParse({
      pages: { home: { hero: { bottomStrip: { text: 42 } } } },
    });

    expect(res.success).toBe(false);
  });
});
