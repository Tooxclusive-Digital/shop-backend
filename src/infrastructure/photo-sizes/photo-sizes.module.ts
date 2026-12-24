import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { PhotoSizesProcessor } from './photo-sizes.processor';
import { PHOTO_SIZES_QUEUE, PhotoSizesService } from './photo-sizes.service';

/** Global: every service that saves a photo asks for its sizes. */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: PHOTO_SIZES_QUEUE })],
  providers: [AwsService, PhotoSizesService, PhotoSizesProcessor],
  exports: [PhotoSizesService],
})
export class PhotoSizesModule {}
