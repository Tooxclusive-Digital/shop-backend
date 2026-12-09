import {
  emailDomain,
  SendingDomainsService,
  verifiedDomainNames,
} from '../services/sending-domains.service';

const domain = (name: string, status = 'verified', sending = 'enabled') => ({
  name,
  status,
  capabilities: { sending, receiving: 'disabled' },
});

describe('verifiedDomainNames', () => {
  it("reads the SDK's nested list and keeps only verified, sending domains", () => {
    const names = verifiedDomainNames({
      data: {
        object: 'list',
        data: [
          domain('salescenta.com'),
          domain('EmiliaDuncan.co.uk'),
          domain('lsahome.co', 'pending'),
          domain('serene.ng', 'verified', 'disabled'),
        ],
      },
      error: null,
    });

    expect([...names].sort()).toEqual(['emiliaduncan.co.uk', 'salescenta.com']);
  });

  it("reads the HTTP API's flat list too", () => {
    expect([...verifiedDomainNames({ data: [domain('centahr.com')] })]).toEqual(
      ['centahr.com'],
    );
  });

  it('gives nothing for an answer it does not recognise', () => {
    expect(verifiedDomainNames(null).size).toBe(0);
    expect(verifiedDomainNames({ error: { message: 'nope' } }).size).toBe(0);
  });
});

describe('emailDomain', () => {
  it('takes the domain from a plain or named address', () => {
    expect(emailDomain('hello@LSAHome.co')).toBe('lsahome.co');
    expect(emailDomain('LSA Home <hello@lsahome.co>')).toBe('lsahome.co');
  });

  it('gives null without an @', () => {
    expect(emailDomain('lsahome.co')).toBeNull();
    expect(emailDomain(null)).toBeNull();
  });
});

describe('SendingDomainsService', () => {
  const serviceWith = (list: jest.Mock) =>
    new SendingDomainsService({ client: { domains: { list } } } as any);

  it('counts salescenta.com without asking Resend', async () => {
    const list = jest.fn();
    const svc = serviceWith(list);

    await expect(svc.isVerified('salescenta.com')).resolves.toBe(true);
    await expect(svc.canSendFrom('hello@salescenta.com')).resolves.toBe(true);
    expect(list).not.toHaveBeenCalled();
  });

  it("checks other domains against Resend's list, asking once", async () => {
    const list = jest.fn(async () => ({
      data: { data: [domain('emiliaduncan.co.uk')] },
      error: null,
    }));
    const svc = serviceWith(list);

    await expect(svc.isVerified('emiliaduncan.co.uk')).resolves.toBe(true);
    await expect(svc.canSendFrom('hello@lsahome.co')).resolves.toBe(false);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('treats only salescenta.com as safe when Resend cannot be reached', async () => {
    const list = jest.fn(async () => {
      throw new Error('network');
    });
    const svc = serviceWith(list);

    await expect(svc.isVerified('emiliaduncan.co.uk')).resolves.toBe(false);
    await expect(svc.isVerified('emiliaduncan.co.uk')).resolves.toBe(false);
    // The failure is remembered for a minute rather than retried per email.
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("treats Resend's error answer like a failure", async () => {
    const list = jest.fn(async () => ({
      data: null,
      error: { message: 'invalid key' },
    }));

    await expect(serviceWith(list).isVerified('lsahome.co')).resolves.toBe(
      false,
    );
  });
});
