import {
  IsEnum,
  IsString,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { isValidPhoneNumber } from 'libphonenumber-js';

@ValidatorConstraint({ name: 'isNigerianPhoneNumber', async: false })
class IsNigerianPhoneNumberConstraint implements ValidatorConstraintInterface {
  validate(value: string) {
    return isValidPhoneNumber(value ?? '', 'NG');
  }
  defaultMessage() {
    return 'customerPhone must be a valid Nigerian phone number';
  }
}

export enum CheckoutPaymentMethodType {
  GATEWAY = 'gateway',
  BANK_TRANSFER = 'bank_transfer',
  CASH = 'cash',
  WHATSAPP = 'whatsapp',
}

export class CompleteCheckoutDto {
  @IsEnum(CheckoutPaymentMethodType, {
    message: 'paymentMethodType must be gateway, bank_transfer, cash, or whatsapp',
  })
  paymentMethodType!: CheckoutPaymentMethodType;

  @ValidateIf((o) => o.paymentMethodType === CheckoutPaymentMethodType.GATEWAY)
  @IsString({ message: 'paymentProvider must be a string' })
  paymentProvider!: string;

  @ValidateIf(
    (o) => o.paymentMethodType === CheckoutPaymentMethodType.WHATSAPP,
  )
  @IsString({ message: 'customerName is required for WhatsApp checkout' })
  customerName!: string;

  @ValidateIf(
    (o) => o.paymentMethodType === CheckoutPaymentMethodType.WHATSAPP,
  )
  @IsString()
  @Validate(IsNigerianPhoneNumberConstraint)
  customerPhone!: string;
}
