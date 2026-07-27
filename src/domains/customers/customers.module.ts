import { Module } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CustomerAuthService } from './customer-auth.service';
import { GoogleCustomerAuthService } from './google-customer-auth.service';
import { JwtService } from '@nestjs/jwt';
import { AdminCustomersService } from './admin-customers.service';
import { MarketingOptInService } from './marketing-opt-in.service';
import { StoresService } from '../commerce/stores/stores.service';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import { MarketingOptInNotificationService } from '../notification/email/services/marketing-opt-in-notification.service';
import { ResendProvider } from '../notification/email/resend.provider';

@Module({
  providers: [
    CustomersService,
    CustomerAuthService,
    GoogleCustomerAuthService,
    JwtService,
    AdminCustomersService,
    MarketingOptInService,
    MarketingOptInNotificationService,
    ResendProvider,
    StoresService,
    AwsService,
  ],
  exports: [
    CustomersService,
    CustomerAuthService,
    GoogleCustomerAuthService,
    AdminCustomersService,
    MarketingOptInService,
  ],
})
export class CustomersModule {}
