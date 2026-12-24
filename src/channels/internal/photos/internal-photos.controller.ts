import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sameSecret } from 'src/infrastructure/ai-service/turn-context';
import { PhotoSizesService } from 'src/infrastructure/photo-sizes/photo-sizes.service';
import { PreparePhotoDto } from './dto/prepare-photo.dto';

/**
 * The storefront asks here when it shows a photo with no ready-made sizes:
 * one uploaded before they existed, or saved some way that doesn't ask for
 * them. Locked by the secret the two already share for cache refreshes.
 */
@Controller('internal/photos')
export class InternalPhotosController {
  constructor(
    private readonly photos: PhotoSizesService,
    private readonly config: ConfigService,
  ) {}

  @Post('prepare')
  @HttpCode(202)
  prepare(
    @Headers('x-revalidate-secret') secret: string | undefined,
    @Body() dto: PreparePhotoDto,
  ) {
    const expected = this.config.get<string>('NEXT_REVALIDATE_SECRET');
    if (!expected || !secret || !sameSecret(secret, expected))
      throw new UnauthorizedException();
    this.photos.prepare(dto.photo);
    return { ok: true };
  }
}
