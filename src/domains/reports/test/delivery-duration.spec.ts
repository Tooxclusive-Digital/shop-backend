import { durationLabel } from '../services/delivery-report.service';

describe('durationLabel', () => {
  it('reads minutes, hours and days', () => {
    expect(durationLabel(null)).toBe('');
    expect(durationLabel(0)).toBe('0m');
    expect(durationLabel(45.4)).toBe('45m');
    expect(durationLabel(65)).toBe('1h 05m');
    expect(durationLabel(24 * 60 + 190)).toBe('1d 3h');
  });
});
