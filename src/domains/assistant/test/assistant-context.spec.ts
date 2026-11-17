/// <reference types="jest" />
import { todayIn } from '../services/assistant-context.service';

describe('todayIn', () => {
  const lateEvening = new Date('2026-11-16T23:30:00Z');

  it("gives the date in the business's own timezone, not the server's", () => {
    // 23:30 UTC on the 16th is already 00:30 on the 17th in Lagos.
    expect(todayIn('Africa/Lagos', lateEvening)).toBe(
      'Tuesday, 17 November 2026',
    );
    expect(todayIn('UTC', lateEvening)).toBe('Monday, 16 November 2026');
  });

  it('falls back to UTC for a timezone name it does not know', () => {
    expect(todayIn('Not/AZone', lateEvening)).toBe('Monday, 16 November 2026');
  });
});
