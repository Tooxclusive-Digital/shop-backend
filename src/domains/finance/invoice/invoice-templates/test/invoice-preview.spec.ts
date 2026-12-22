import { InvoiceTemplatesService } from '../invoice-templates.service';
import { globalInvoiceTemplates } from '../templates/global-invoice-templates';

const preview = async (
  template: (typeof globalInvoiceTemplates)[number],
  bankDetails: Record<string, string> | null,
) => {
  const service = new InvoiceTemplatesService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  jest.spyOn(service, 'getBranding').mockResolvedValue({ bankDetails } as any);
  jest
    .spyOn(service, 'getDefaultSystemTemplate')
    .mockResolvedValue({ id: 'template-1', ...template } as any);

  return (await service.previewForCompany('company-1')).html;
};

describe.each(globalInvoiceTemplates)('$name preview', (template) => {
  const bank = {
    bankName: 'Sample Bank',
    accountName: 'Sample Shop',
    accountNumber: '0000000000',
  };

  it('opens when the bank details have no sort code', async () => {
    const html = await preview(template, bank);
    expect(html).toContain('Sample Bank');
    expect(html).not.toContain('Sort code');
  });

  it('opens when there are no bank details at all', async () => {
    await expect(preview(template, null)).resolves.toContain('INV-0001');
  });

  it('prints the sort code when there is one', async () => {
    const html = await preview(template, { ...bank, sortCode: '00-00-00' });
    expect(html).toContain('00-00-00');
  });
});
