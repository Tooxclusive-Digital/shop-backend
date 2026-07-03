import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { ShippingOptionsService } from "../../../../domains/fulfillment/shipping/services/shipping-options.service";
export declare class StorefrontShippingController extends BaseController {
    private readonly options;
    constructor(options: ShippingOptionsService);
    list(companyId: string, storeId: string, state?: string): Promise<{
        id: string;
        companyId: string;
        storeId: string;
        name: string;
        states: string[];
        price: string;
        isActive: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
    }[]>;
}
