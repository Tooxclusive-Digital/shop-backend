import { Module } from '@nestjs/common';
import { CentahrModule } from 'src/domains/integration/centahr/centahr.module';
import { CentahrAdminController } from './centahr-admin.controller';

@Module({
  imports: [CentahrModule],
  controllers: [CentahrAdminController],
})
export class CentahrAdminModule {}
