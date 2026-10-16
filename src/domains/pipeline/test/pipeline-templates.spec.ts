import {
  DEFAULT_TEMPLATE_KEY,
  PIPELINE_TEMPLATES,
  suggestedTemplateKey,
} from '../pipeline-templates';

describe('pipeline templates', () => {
  it.each(PIPELINE_TEMPLATES.map((t) => [t.key, t] as const))(
    '%s can run a deal from start to finish',
    (_key, template) => {
      const types = template.stages.map((s) => s.type);
      expect(types.filter((t) => t === 'open').length).toBeGreaterThan(0);
      expect(types.filter((t) => t === 'on_hold')).toHaveLength(1);
      expect(types.filter((t) => t === 'won')).toHaveLength(1);
      expect(types.filter((t) => t === 'lost')).toHaveLength(1);

      // Board order: the open stages, then on hold, won and lost.
      const firstClosing = types.findIndex((t) => t !== 'open');
      expect(types.slice(firstClosing)).toEqual(['on_hold', 'won', 'lost']);

      const names = template.stages.map((s) => s.name.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
    },
  );

  it.each(PIPELINE_TEMPLATES.map((t) => [t.key, t] as const))(
    '%s gets likelier as a deal moves along',
    (_key, template) => {
      const open = template.stages.filter((s) => s.type === 'open');
      const chances = open.map((s) => s.winProbability);
      expect([...chances].sort((a, b) => a - b)).toEqual(chances);
      for (const s of template.stages) {
        expect(s.winProbability).toBeGreaterThanOrEqual(0);
        expect(s.winProbability).toBeLessThanOrEqual(100);
      }
    },
  );

  it('gives every open stage a follow-up and no closed one', () => {
    for (const t of PIPELINE_TEMPLATES) {
      for (const s of t.stages) {
        if (s.type === 'open') expect(s.followUpDays).not.toBeNull();
        else expect(s.followUpDays).toBeNull();
      }
    }
  });

  it('suggests a template from the sign-up industry', () => {
    expect(suggestedTemplateKey('home')).toBe('home_furnishings');
    expect(suggestedTemplateKey('fashion')).toBe(DEFAULT_TEMPLATE_KEY);
    expect(suggestedTemplateKey(null)).toBe(DEFAULT_TEMPLATE_KEY);
    expect(PIPELINE_TEMPLATES.some((t) => t.key === DEFAULT_TEMPLATE_KEY)).toBe(
      true,
    );
  });
});
