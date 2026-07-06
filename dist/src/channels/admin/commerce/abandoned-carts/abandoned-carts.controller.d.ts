import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { User } from '../../common/types/user.type';
import { AbandonedCartService } from "../../../../domains/commerce/cart/services/abandoned-cart.service";
import { ListAbandonedCartsDto } from './dto/list-abandoned-carts.dto';
export declare class AbandonedCartsController extends BaseController {
    private readonly abandonedCart;
    constructor(abandonedCart: AbandonedCartService);
    list(user: User, dto: ListAbandonedCartsDto): Promise<({
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        abandonedAt: any;
        recoverySentAt: any;
        itemCount: any;
    } | {
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        abandonedAt: any;
        recoverySentAt: any;
        itemCount: any;
    })[]>;
    detail(user: User, id: string): Promise<{
        items: {
            id: string;
            name: string;
            sku: string | null;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
        }[];
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        subtotal: any;
        abandonedAt: any;
        recoverySentAt: any;
        recoveryTokenExpiresAt: any;
    } | {
        items: {
            id: string;
            name: string;
            sku: string | null;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
        }[];
        id: any;
        storeId: any;
        storeName: string | null;
        customerId: any;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: any;
        total: any;
        subtotal: any;
        abandonedAt: any;
        recoverySentAt: any;
        recoveryTokenExpiresAt: any;
    }>;
    sendRecovery(user: User, id: string): Promise<{
        sent: boolean;
    }>;
}
