import { Module } from '@nestjs/common';
import { ExternalProductsController } from './v1/products.controller';
import { ExternalInventoryController } from './v1/inventory.controller';
import { ExternalCustomersController } from './v1/customers.controller';
import { ExternalOrdersController } from './v1/orders.controller';

/**
 * Third-party integration channel (API-key authenticated, versioned under /v1).
 * Read-mostly by design: payments, invoices, and delivery-fee calculation are
 * intentionally not exposed here — payment/delivery status is read via the
 * order resource.
 */
@Module({
  controllers: [
    ExternalProductsController,
    ExternalInventoryController,
    ExternalCustomersController,
    ExternalOrdersController,
  ],
})
export class ExternalModule {}
