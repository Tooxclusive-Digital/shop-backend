// location-access.module.ts
import { Global, Module } from '@nestjs/common';
import { LocationAccessService } from './location-access.service';

/** Global, so any controller that acts at a location can check it. */
@Global()
@Module({
  providers: [LocationAccessService],
  exports: [LocationAccessService],
})
export class LocationAccessModule {}
