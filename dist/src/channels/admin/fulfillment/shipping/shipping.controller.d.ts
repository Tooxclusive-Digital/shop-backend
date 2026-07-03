import { User } from "../../common/types/user.type";
import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { ShippingOptionsService } from "../../../../domains/fulfillment/shipping/services/shipping-options.service";
export declare class ShippingController extends BaseController {
    private readonly options;
    constructor(options: ShippingOptionsService);
    listOptions(user: User, storeId: string): Promise<{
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
    createOption(user: User, body: {
        storeId: string;
        name: string;
        states?: string[];
        price?: number;
        isActive?: boolean;
        sortOrder?: number;
    }): Promise<{
        id: string;
        name: string;
        isActive: boolean;
        createdAt: Date;
        updatedAt: Date;
        companyId: string;
        storeId: string;
        sortOrder: number;
        price: string;
        states: string[];
    }>;
    updateOption(user: User, id: string, body: {
        name?: string;
        states?: string[];
        price?: number;
        isActive?: boolean;
        sortOrder?: number;
    }): Promise<{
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
    }>;
    removeOption(user: User, id: string): Promise<{
        ok: boolean;
    }>;
    toggleOption(user: User, id: string): Promise<{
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
    }>;
}
