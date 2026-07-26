import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

type PreviewTokenPayload = {
  storeId: string;
  purpose: 'storefront-draft-preview';
};

/**
 * Signed, short-lived tokens that let a merchant preview their draft
 * storefront on the real live domain (?preview_token=...) without
 * publishing — same mechanism Shopify uses for theme preview links,
 * rather than a separate preview subdomain per store.
 */
@Injectable()
export class StorefrontPreviewTokenService {
  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {}

  sign(storeId: string): string {
    const secret = this.configService.get<string>('JWT_SECRET');
    const payload: PreviewTokenPayload = {
      storeId,
      purpose: 'storefront-draft-preview',
    };
    return this.jwtService.sign(payload, {
      secret,
      expiresIn: '30m',
    });
  }

  verify(token: string, storeId: string): boolean {
    try {
      const secret = this.configService.get<string>('JWT_SECRET');
      const payload = this.jwtService.verify<PreviewTokenPayload>(token, {
        secret,
      });
      return (
        payload.purpose === 'storefront-draft-preview' &&
        payload.storeId === storeId
      );
    } catch {
      return false;
    }
  }

  verifyOrThrow(token: string, storeId: string) {
    if (!this.verify(token, storeId)) {
      throw new UnauthorizedException('Invalid or expired preview token');
    }
  }
}
