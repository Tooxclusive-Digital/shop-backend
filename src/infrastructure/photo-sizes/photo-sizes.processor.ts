import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PHOTO_SIZES_QUEUE, PhotoSizesService } from './photo-sizes.service';

/** One photo at a time, so a big batch never crowds out shoppers. */
@Processor(PHOTO_SIZES_QUEUE, { concurrency: 1 })
export class PhotoSizesProcessor extends WorkerHost {
  private readonly logger = new Logger(PhotoSizesProcessor.name);

  constructor(private readonly photos: PhotoSizesService) {
    super();
  }

  async process(job: Job<{ key: string }>): Promise<{ made: boolean }> {
    const made = await this.photos.make(job.data.key);
    if (!made) this.logger.log(`No sizes for ${job.data.key}: not a photo`);
    return { made };
  }
}
