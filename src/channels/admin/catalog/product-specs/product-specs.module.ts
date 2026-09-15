import { Module } from '@nestjs/common';
import { ProductSpecsController } from './product-specs.controller';

@Module({
  controllers: [ProductSpecsController],
})
export class AdminProductSpecsModule {}
