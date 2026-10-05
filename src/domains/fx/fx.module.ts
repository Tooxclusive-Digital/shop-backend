import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ExchangeRatesService } from './exchange-rates.service';
import { ExchangeRatesCronService } from './exchange-rates.cron.service';

@Module({
  imports: [HttpModule],
  providers: [ExchangeRatesService, ExchangeRatesCronService],
  exports: [ExchangeRatesService],
})
export class FxModule {}
