import { S3Client } from '@aws-sdk/client-s3';
import { AwsService } from '../aws.service';

/**
 * Uploads ask for a public-read ACL unless AWS_S3_PUBLIC_READ=false: a new
 * bucket with ACLs switched off refuses any upload that asks for one.
 */
describe('AwsService public-read ACL', () => {
  const presignedAcl = async (setting: string | undefined) => {
    const config = {
      get: (key: string) =>
        ({
          AWS_REGION: 'eu-west-3',
          AWS_BUCKET_NAME: 'salescenta',
          AWS_S3_PUBLIC_READ: setting,
        })[key],
    };
    const aws = new AwsService(config as any, {} as any);
    // Fixed credentials so signing skips the SDK's credential lookup.
    (aws as any).s3Client = new S3Client({
      region: 'eu-west-3',
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    const { uploadUrl } = await aws.createPresignedPutUrl({
      key: 'companies/c-1/media/test.webp',
      contentType: 'image/webp',
    } as any);
    return new URL(uploadUrl).searchParams.get('x-amz-acl');
  };

  it('asks for public-read when the setting is unset', async () => {
    expect(await presignedAcl(undefined)).toBe('public-read');
  });

  it('leaves the ACL off when AWS_S3_PUBLIC_READ=false', async () => {
    expect(await presignedAcl('false')).toBeNull();
    expect(await presignedAcl(' FALSE ')).toBeNull();
  });
});
