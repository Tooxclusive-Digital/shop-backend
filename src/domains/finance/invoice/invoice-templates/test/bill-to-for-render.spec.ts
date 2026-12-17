/// <reference types="jest" />
import { billToForRender } from '../invoice-pdf.service';

describe('billToForRender', () => {
  // An invoice issued before the duplicate-company rule still prints once.
  it('drops a stored company that only repeats the name', () => {
    expect(
      billToForRender({
        name: 'The Wheatbaker Hotel',
        companyName: 'The Wheatbaker Hotel',
        address: '4 Onitolo Road, Ikoyi, Lagos, Nigeria',
      }),
    ).toMatchObject({
      name: 'The Wheatbaker Hotel',
      companyName: '',
      attention: '',
      taxId: '',
    });
  });

  it('keeps a different company, and fills a missing snapshot', () => {
    expect(
      billToForRender({ name: 'Ada Obi', companyName: 'Obi Trading' })
        .companyName,
    ).toBe('Obi Trading');
    expect(billToForRender(null)).toEqual({
      name: 'Customer',
      attention: '',
      address: '',
      email: '',
      phone: '',
      taxId: '',
      companyName: '',
    });
  });
});
