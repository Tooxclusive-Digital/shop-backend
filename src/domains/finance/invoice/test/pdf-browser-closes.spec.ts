import { chromium } from 'playwright-chromium';
import { InvoicePdfService } from '../invoice-templates/invoice-pdf.service';
import { PaymentReceiptService } from 'src/domains/finance/payment/services/payment-receipt.service';
import { CampaignReportPdfService } from 'src/domains/campaigns/services/campaign-report-pdf.service';
import { BarcodeService } from 'src/domains/catalog/services/barcode.service';
import { QuotePdfService } from 'src/domains/commerce/quote/quote-pdf.service';

/**
 * Each PDF opens its own Chrome. One left open after a failed PDF (an
 * image that never finishes loading times out after 30 seconds) holds its
 * memory until the server restarts.
 */
jest.mock('playwright-chromium', () => ({ chromium: { launch: jest.fn() } }));

type PdfMaker = { htmlToPdf: (...args: unknown[]) => Promise<unknown> };

const makers: [string, { prototype: object }, unknown[]][] = [
  ['invoice', InvoicePdfService, ['<p></p>']],
  ['receipt', PaymentReceiptService, ['<p></p>']],
  ['campaign report', CampaignReportPdfService, ['<p></p>']],
  ['barcode labels', BarcodeService, ['<p></p>']],
  ['quote', QuotePdfService, ['<p></p>', { leftHtml: '', rightHtml: '' }]],
];

describe('PDF browsers', () => {
  it.each(makers)(
    'closes the browser when the %s PDF fails',
    async (_name, service, args) => {
      const close = jest.fn().mockResolvedValue(undefined);
      (chromium.launch as jest.Mock).mockResolvedValue({
        close,
        newContext: () =>
          Promise.resolve({
            newPage: () =>
              Promise.resolve({
                setContent: () => Promise.reject(new Error('Timeout 30000ms')),
              }),
          }),
      });
      const maker = Object.create(service.prototype) as PdfMaker;

      await expect(maker.htmlToPdf(...args)).rejects.toThrow('Timeout 30000ms');
      expect(close).toHaveBeenCalledTimes(1);
    },
  );
});
