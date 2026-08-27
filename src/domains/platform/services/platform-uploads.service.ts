import { Injectable } from '@nestjs/common';
import { AwsService } from 'src/infrastructure/aws/aws.service';

function sanitizeFileName(name: string): string {
  return (name || 'upload')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 120);
}

/**
 * Cover-image uploads for platform posts — same bucket and credentials as
 * tenant media, under a platform-posts/ prefix.
 *
 * publicRead is pinned OFF. AwsService defaults it on (publicReadEnabled()
 * returns true regardless of AWS_S3_PUBLIC_READ), which sets
 * `ACL: 'public-read'` on the PUT — and this bucket has ACLs disabled
 * (Object Ownership = bucket owner enforced), so that request is rejected.
 * Public read comes from the bucket policy instead, which is how landing-app
 * presigned these uploads before they moved here.
 */
@Injectable()
export class PlatformUploadsService {
  constructor(private readonly aws: AwsService) {}

  async createUploadUrl(params: { fileName: string; contentType: string }) {
    return this.aws.createPresignedPutUrl({
      key: `platform-posts/${Date.now()}-${sanitizeFileName(params.fileName)}`,
      contentType: params.contentType,
      publicRead: false,
    });
  }
}
