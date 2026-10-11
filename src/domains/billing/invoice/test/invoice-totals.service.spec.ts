/// <reference types="jest" />
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { InvoiceTotalsService } from 'src/domains/billing/invoice/invoice-totals.service';
import { LineForCalc } from 'src/domains/billing/invoice/input/invoice-totals.type';

describe('InvoiceTotalsService', () => {
  let service: InvoiceTotalsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [InvoiceTotalsService],
    }).compile();

    service = module.get<InvoiceTotalsService>(InvoiceTotalsService);
  });

  describe('calcLine', () => {
    it('returns zero tax when taxExempt is true', () => {
      const line: LineForCalc = {
        quantity: 3,
        unitPriceMinor: 2000,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: true },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 6000,
        taxMinor: 0,
        lineTotalMinor: 6000,
      });
    });

    it('returns zero tax when rateBps is 0', () => {
      const line: LineForCalc = {
        quantity: 2,
        unitPriceMinor: 5000,
        tax: { taxRateBps: 0, taxInclusive: false, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 10000,
        taxMinor: 0,
        lineTotalMinor: 10000,
      });
    });

    it('returns zero tax when rateBps is negative', () => {
      const line: LineForCalc = {
        quantity: 1,
        unitPriceMinor: 3000,
        tax: { taxRateBps: -100, taxInclusive: false, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 3000,
        taxMinor: 0,
        lineTotalMinor: 3000,
      });
    });

    it('calculates exclusive tax correctly (qty=2, unit=5000, rate=750bps)', () => {
      const line: LineForCalc = {
        quantity: 2,
        unitPriceMinor: 5000,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 10000,
        taxMinor: 750,
        lineTotalMinor: 10750,
      });
    });

    it('calculates inclusive tax correctly (qty=1, unit=10000, rate=750bps)', () => {
      const line: LineForCalc = {
        quantity: 1,
        unitPriceMinor: 10000,
        tax: { taxRateBps: 750, taxInclusive: true, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 9302,
        taxMinor: 698,
        lineTotalMinor: 10000,
      });
    });

    it('inclusive tax: gross already contains tax so total equals gross', () => {
      const line: LineForCalc = {
        quantity: 2,
        unitPriceMinor: 1000,
        tax: { taxRateBps: 1000, taxInclusive: true, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result.lineTotalMinor).toBe(2000);
      expect(result.taxMinor + result.lineNetMinor).toBe(2000);
    });

    it('exclusive tax: net equals gross and total equals gross + tax', () => {
      const line: LineForCalc = {
        quantity: 1,
        unitPriceMinor: 10000,
        tax: { taxRateBps: 2000, taxInclusive: false, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result.lineNetMinor).toBe(10000);
      expect(result.taxMinor).toBe(2000);
      expect(result.lineTotalMinor).toBe(12000);
    });

    it('throws BadRequestException when quantity is 0', () => {
      const line: LineForCalc = {
        quantity: 0,
        unitPriceMinor: 5000,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('throws BadRequestException when quantity is negative', () => {
      const line: LineForCalc = {
        quantity: -1,
        unitPriceMinor: 5000,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('throws BadRequestException when unitPriceMinor is negative', () => {
      const line: LineForCalc = {
        quantity: 1,
        unitPriceMinor: -100,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('throws BadRequestException when quantity is not a number', () => {
      const line = {
        quantity: 'two' as any,
        unitPriceMinor: 5000,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('throws BadRequestException when unitPriceMinor is not a number', () => {
      const line = {
        quantity: 1,
        unitPriceMinor: NaN,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('throws BadRequestException when taxRateBps is not a number', () => {
      const line = {
        quantity: 1,
        unitPriceMinor: 5000,
        tax: {
          taxRateBps: 'high' as any,
          taxInclusive: false,
          taxExempt: false,
        },
      };
      expect(() => service.calcLine(line)).toThrow(BadRequestException);
    });

    it('handles zero unit price with positive quantity', () => {
      const line: LineForCalc = {
        quantity: 5,
        unitPriceMinor: 0,
        tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
      };
      const result = service.calcLine(line);
      expect(result).toEqual({
        lineNetMinor: 0,
        taxMinor: 0,
        lineTotalMinor: 0,
      });
    });
  });

  describe('calcInvoice', () => {
    it('sums multiple lines correctly', () => {
      const lines: LineForCalc[] = [
        {
          quantity: 2,
          unitPriceMinor: 5000,
          tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
        },
        {
          quantity: 1,
          unitPriceMinor: 10000,
          tax: { taxRateBps: 750, taxInclusive: true, taxExempt: false },
        },
        {
          quantity: 3,
          unitPriceMinor: 2000,
          tax: { taxRateBps: 0, taxInclusive: false, taxExempt: false },
        },
      ];
      const result = service.calcInvoice(lines);
      expect(result.subtotalMinor).toBe(10000 + 9302 + 6000);
      expect(result.taxMinor).toBe(750 + 698 + 0);
      expect(result.totalMinor).toBe(10750 + 10000 + 6000);
    });

    it('sums a single line correctly', () => {
      const lines: LineForCalc[] = [
        {
          quantity: 2,
          unitPriceMinor: 5000,
          tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
        },
      ];
      const result = service.calcInvoice(lines);
      expect(result).toEqual({
        subtotalMinor: 10000,
        taxMinor: 750,
        totalMinor: 10750,
      });
    });

    it('returns all-zero totals for exempt lines', () => {
      const lines: LineForCalc[] = [
        {
          quantity: 1,
          unitPriceMinor: 5000,
          tax: { taxRateBps: 750, taxInclusive: false, taxExempt: true },
        },
        {
          quantity: 2,
          unitPriceMinor: 1000,
          tax: { taxRateBps: 500, taxInclusive: false, taxExempt: true },
        },
      ];
      const result = service.calcInvoice(lines);
      expect(result.taxMinor).toBe(0);
      expect(result.subtotalMinor).toBe(7000);
      expect(result.totalMinor).toBe(7000);
    });

    it('throws BadRequestException when lines array is empty', () => {
      expect(() => service.calcInvoice([])).toThrow(BadRequestException);
    });

    it('throws BadRequestException if any line has invalid quantity', () => {
      const lines: LineForCalc[] = [
        {
          quantity: 1,
          unitPriceMinor: 5000,
          tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
        },
        {
          quantity: 0,
          unitPriceMinor: 3000,
          tax: { taxRateBps: 750, taxInclusive: false, taxExempt: false },
        },
      ];
      expect(() => service.calcInvoice(lines)).toThrow(BadRequestException);
    });
  });

  describe('calcDiscountedTotals', () => {
    const line = (
      unitPriceMinor: number,
      tax: { rate: number; inclusive: boolean } | null,
    ): LineForCalc => ({
      quantity: 1,
      unitPriceMinor,
      tax: {
        taxRateBps: tax?.rate ?? 0,
        taxInclusive: tax?.inclusive ?? false,
        taxExempt: !tax,
      },
    });

    it('adds exclusive tax on top', () => {
      expect(
        service.calcDiscountedTotals(
          [line(10_000, { rate: 750, inclusive: false })],
          0,
          0,
        ),
      ).toEqual({ subtotalMinor: 10_000, taxMinor: 750, totalMinor: 10_750 });
    });

    it('extracts inclusive tax without changing the total', () => {
      expect(
        service.calcDiscountedTotals(
          [line(10_750, { rate: 750, inclusive: true })],
          0,
          0,
        ),
      ).toEqual({ subtotalMinor: 10_000, taxMinor: 750, totalMinor: 10_750 });
    });

    it('takes the discount off the taxable base, scales tax, and adds shipping untaxed', () => {
      // base 10,000 - 2,000 = 8,000 (ratio 0.8) → tax 750 × 0.8 = 600
      expect(
        service.calcDiscountedTotals(
          [line(10_000, { rate: 750, inclusive: false })],
          2_000,
          1_500,
        ),
      ).toEqual({ subtotalMinor: 11_500, taxMinor: 600, totalMinor: 10_100 });
    });

    it('never lets a discount larger than the goods eat into shipping', () => {
      expect(
        service.calcDiscountedTotals([line(1_000, null)], 5_000, 1_500),
      ).toEqual({ subtotalMinor: 2_500, taxMinor: 0, totalMinor: 1_500 });
    });
  });
});
