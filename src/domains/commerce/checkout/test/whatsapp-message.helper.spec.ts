import { buildWhatsAppOrderMessage } from '../helpers/whatsapp-message.helper';

describe('buildWhatsAppOrderMessage', () => {
  const base = {
    storeName: 'Lekki Store',
    reference: 'SC-000012',
    items: [{ name: 'Bath Towel', quantity: 2, unitPrice: 25500 }],
    total: 51000,
    currency: 'NGN',
    customerName: 'Ada Okafor',
  };

  it("includes the customer's phone under their name", () => {
    const lines = buildWhatsAppOrderMessage({
      ...base,
      customerPhone: '+2348031234567',
    }).split('\n');

    expect(lines.slice(-2)).toEqual([
      'Name: Ada Okafor',
      'Phone: +2348031234567',
    ]);
  });

  it('leaves the phone line out when there is none', () => {
    expect(buildWhatsAppOrderMessage(base)).not.toContain('Phone:');
  });
});
