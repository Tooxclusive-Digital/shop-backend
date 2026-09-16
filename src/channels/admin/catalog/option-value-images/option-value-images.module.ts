import { Module } from '@nestjs/common';
import { OptionValueImagesController } from './option-value-images.controller';

@Module({
  controllers: [OptionValueImagesController],
})
export class AdminOptionValueImagesModule {}
