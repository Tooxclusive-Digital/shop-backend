import {
  RULES,
  RULE_KEYS,
  isRuleKey,
  resolveSetting,
  settingProblem,
  waitHours,
} from '../automation-rules';

describe('automation rules', () => {
  it('emails no customer until someone says so', () => {
    for (const key of ['reply', 'quote', 'invoice'] as const) {
      expect(RULES[key].mode).toBe('ask');
    }
    expect(RULES.quiet.mode).toBe('ask');
    expect(RULES.review.mode).toBe('off');
    expect(RULES.cart.mode).toBe('off');
    expect(RULES.weekly.mode).toBe('off');
  });

  it('never lets orders be marked as sent by themselves', () => {
    expect(RULES.orders.modes).not.toContain('auto');
    expect(settingProblem('orders', { mode: 'auto' })).toBeTruthy();
    expect(resolveSetting('orders', { mode: 'auto' }).mode).toBe('ask');
  });

  it('has a default each field allows', () => {
    for (const key of RULE_KEYS) {
      const { config } = resolveSetting(key);
      expect(settingProblem(key, { config })).toBeNull();
    }
  });

  it('reads an option since taken away as the default', () => {
    expect(
      resolveSetting('quote', { config: { first: 99 } }).config.first,
    ).toBe(3);
  });

  it('refuses settings it doesn’t have', () => {
    expect(settingProblem('quote', { config: { first: 4 } })).toBeTruthy();
    expect(settingProblem('quote', { config: { colour: 1 } })).toBeTruthy();
    expect(settingProblem('quote', { config: { message: '  ' } })).toBe(
      'Write the message',
    );
    expect(settingProblem('quote', { config: { second: 0 } })).toBeNull();
  });

  it('no longer writes to customers after a sale', () => {
    // Review requests ask how it went; a second message repeated them.
    expect(isRuleKey('after')).toBe(false);
  });

  it('reads the reply wait in hours', () => {
    expect(waitHours('hour')).toBe(1);
    expect(waitHours('4_hours')).toBe(4);
    expect(waitHours('day')).toBe(24);
  });
});
