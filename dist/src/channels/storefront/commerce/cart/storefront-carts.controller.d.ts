import { FastifyReply } from 'fastify';
import { BaseController } from "../../../../infrastructure/interceptor/base.controller";
import { CreateCartDto, AddCartItemDto, UpdateCartItemDto, ApplyDiscountCodeDto } from './dto';
import { CartService } from "../../../../domains/commerce/cart/cart.service";
import { AbandonedCartService } from "../../../../domains/commerce/cart/services/abandoned-cart.service";
import { AuthCustomer } from '../../common/types/customers';
export declare class StorefrontCartController extends BaseController {
    private readonly cartService;
    private readonly abandonedCartService;
    constructor(cartService: CartService, abandonedCartService: AbandonedCartService);
    recoverCart(token: string): Promise<{
        cartId: any;
        guestToken: any;
        customerId: any;
        storeId: any;
        items: {
            id: string;
            companyId: string;
            cartId: string;
            productId: string;
            variantId: string | null;
            sku: string | null;
            name: string;
            quantity: number;
            unitPrice: string;
            lineSubtotal: string;
            lineDiscountTotal: string;
            lineTaxTotal: string;
            lineTotal: string;
            attributes: Record<string, any> | null;
            metadata: Record<string, any> | null;
            createdAt: Date;
            updatedAt: Date;
        }[];
    }>;
    private attachRotatedCartToken;
    createGuestCart(companyId: string, storeId: string, dto: CreateCartDto, ip: string, reply: FastifyReply): Promise<never>;
    getCart(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string): Promise<never>;
    items(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string): Promise<never>;
    addItem(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, dto: AddCartItemDto, ip: string): Promise<never>;
    addBundleItem(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, dto: {
        bundleProductId: string;
        quantity: number;
        selections: {
            componentProductId: string;
            variantId: string;
        }[];
    }, ip: string): Promise<never>;
    updateItemQty(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, cartItemId: string, dto: UpdateCartItemDto, ip: string): Promise<never>;
    removeItem(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, cartItemId: string, ip: string): Promise<never>;
    applyDiscountCode(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, dto: ApplyDiscountCodeDto, ip: string): Promise<never>;
    removeDiscountCode(req: any, reply: FastifyReply, companyId: string, storeId: string, cartId: string, ip: string): Promise<never>;
    claimCart(req: any, reply: FastifyReply, companyId: string, storeId: string, customer: AuthCustomer, ip: string): Promise<never>;
}
