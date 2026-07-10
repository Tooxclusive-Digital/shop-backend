import { Module } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { ApiUsageService } from './api-usage.service';

@Module({
  providers: [ApiKeysService, ApiUsageService],
  exports: [ApiKeysService, ApiUsageService],
})
export class ApiKeysModule {}
