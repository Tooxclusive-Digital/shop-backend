import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesModule } from 'src/domains/expenses/expenses.module';
import { AwsService } from 'src/infrastructure/aws/aws.service';

@Module({
  imports: [ExpensesModule],
  controllers: [ExpensesController],
  // The controller presigns the receipt upload itself, so it needs its
  // own instance — the domain module exports services, not AwsService.
  providers: [AwsService],
})
export class AdminExpensesModule {}
