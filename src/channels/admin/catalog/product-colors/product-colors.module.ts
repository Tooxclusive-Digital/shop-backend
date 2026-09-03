import { Module } from '@nestjs/common';
import { ProductColorsController } from './product-colors.controller';

@Module({
  controllers: [ProductColorsController],
})
export class AdminProductColorsModule {}
