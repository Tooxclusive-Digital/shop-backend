import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { User } from '../../common/types/user.type';
import { AbandonedCartService } from "../../../../domains/commerce/cart/services/abandoned-cart.service";
import { ListAbandonedCartsDto } from './dto/list-abandoned-carts.dto';
export declare class AbandonedCartsController extends BaseController {
    private readonly abandonedCart;
    constructor(abandonedCart: AbandonedCartService);
    list(user: User, dto: ListAbandonedCartsDto): Promise<{
        id: string;
        storeId: string;
        storeName: string | null;
        customerId: string | null;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: string;
        total: string;
        abandonedAt: Date | null;
        recoverySentAt: Date | null;
        itemCount: any;
    }[]>;
    detail(user: User, id: string): Promise<{
        items: {
            id: string;
            name: string;
            sku: string | null;
            quantity: number;
            unitPrice: string;
            lineTotal: string;
        }[];
        id: string;
        storeId: string;
        storeName: string | null;
        customerId: string | null;
        customerEmail: string | null;
        customerFirstName: string | null;
        customerLastName: string | null;
        currency: string;
        total: string;
        subtotal: string;
        abandonedAt: Date | null;
        recoverySentAt: Date | null;
        recoveryTokenExpiresAt: Date | null;
    }>;
    sendRecovery(user: User, id: string): Promise<{
        sent: boolean;
    }>;
}
