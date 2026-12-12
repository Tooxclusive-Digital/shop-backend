import {
  adjustmentNote,
  adjustmentReasonProblem,
  isAdjustmentReason,
} from '../adjustment-reasons';

describe('adjustment reasons', () => {
  it('knows the reasons the admin offers', () => {
    expect(isAdjustmentReason('damaged')).toBe(true);
    expect(isAdjustmentReason('stock_level_set')).toBe(false);
    expect(isAdjustmentReason(undefined)).toBe(false);
  });

  it('keeps each reason to its direction', () => {
    expect(adjustmentReasonProblem('received', 5, null)).toBeNull();
    expect(adjustmentReasonProblem('received', -5, null)).toMatch(/adds/);
    expect(adjustmentReasonProblem('damaged', -1, null)).toBeNull();
    expect(adjustmentReasonProblem('damaged', 1, null)).toMatch(/removes/);
    expect(adjustmentReasonProblem('lost', 2, null)).toMatch(/removes/);
    expect(adjustmentReasonProblem('own_use', 2, null)).toMatch(/removes/);
    expect(adjustmentReasonProblem('count_correction', 3, null)).toBeNull();
    expect(adjustmentReasonProblem('count_correction', -3, null)).toBeNull();
  });

  it('asks for a note with Other', () => {
    expect(adjustmentReasonProblem('other', -1, '  ')).toMatch(/Say what/);
    expect(
      adjustmentReasonProblem('other', -1, 'Sample for a client'),
    ).toBeNull();
  });

  it('writes the reason and the note on the movement', () => {
    expect(adjustmentNote('damaged', 'Water leak', -2)).toBe(
      'Damaged: Water leak',
    );
    expect(adjustmentNote('lost', '', -1)).toBe('Lost or stolen');
    expect(adjustmentNote('other', 'Sample', -1)).toBe('Sample');
  });

  it('keeps the old note when no reason is given', () => {
    expect(adjustmentNote(undefined, undefined, 3)).toBe('Stock added (+3)');
    expect(adjustmentNote(undefined, null, -3)).toBe('Stock removed (-3)');
    expect(adjustmentNote(undefined, 'From the assistant', -3)).toBe(
      'From the assistant',
    );
  });
});
