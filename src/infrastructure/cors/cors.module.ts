import { Module } from '@nestjs/common';
import { StoreDomainHostsService } from './store-domain-hosts.service';

@Module({
  providers: [StoreDomainHostsService],
})
export class CorsModule {}
