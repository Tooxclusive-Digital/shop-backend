import { Global, Module } from '@nestjs/common';
import { AuditLogService } from './audit-log.service';
import { DrizzleModule } from 'src/infrastructure/drizzle/drizzle.module';

/**
 * Global, like the cache: every domain records actions, and threading an
 * import through a dozen modules to write a log line is noise rather than
 * meaningful coupling.
 */
@Global()
@Module({
  imports: [DrizzleModule],
  providers: [AuditLogService],
  exports: [AuditLogService],
})
export class AuditLogModule {}
