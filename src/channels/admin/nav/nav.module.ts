import { Module } from '@nestjs/common';
import { NavController } from './nav.controller';
import { NavModule } from 'src/domains/nav/nav.module';

@Module({
  imports: [NavModule],
  controllers: [NavController],
})
export class AdminNavModule {}
