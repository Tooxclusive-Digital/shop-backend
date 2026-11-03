import { ConfigService } from '@nestjs/config';
import { AwsService } from '../aws.service';

const service = (env: Record<string, string | undefined>) =>
  new AwsService(
    { get: (k: string) => env[k] } as unknown as ConfigService,
    null as never,
  );

const S3 = { AWS_REGION: 'eu-west-3', AWS_BUCKET_NAME: 'centa-hr' };
const KEY = 'companies/c1/products/p1.webp';

describe('AwsService.publicUrlForKey', () => {
  it('saves files under the CDN when one is set', () => {
    expect(
      service({
        ...S3,
        CDN_BASE_URL: 'https://cdn.salescenta.com',
      }).publicUrlForKey(KEY),
    ).toBe(`https://cdn.salescenta.com/${KEY}`);
  });

  it('ignores a trailing slash on the CDN address', () => {
    expect(
      service({
        ...S3,
        CDN_BASE_URL: 'https://cdn.salescenta.com/',
      }).publicUrlForKey(KEY),
    ).toBe(`https://cdn.salescenta.com/${KEY}`);
  });

  it('falls back to the bucket without a CDN (local development)', () => {
    expect(service(S3).publicUrlForKey(KEY)).toBe(
      `https://centa-hr.s3.eu-west-3.amazonaws.com/${KEY}`,
    );
  });
});
