import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../../infrastructure/cache/cache.service";
import { AuditService } from "../../audit/audit.service";
import { User } from "../../../channels/admin/common/types/user.type";
import { checkouts, checkoutItems } from "../../../infrastructure/drizzle/schema";
import { CartService } from "../cart/cart.service";
import { ShippingOptionsService } from "../../fulfillment/shipping/services/shipping-options.service";
import { CreateCheckoutFromCartDto } from './dto/create-checkout-from-cart.dto';
import { SetCheckoutShippingDto } from './dto/set-checkout-shipping.dto';
import { SetCheckoutPickupDto } from './dto/set-checkout-pickup.dto';
import { ListCheckoutsDto } from './dto/list-checkouts.dto';
import { InventoryStockService } from '../inventory/services/inventory-stock.service';
import { InvoiceService } from "../../billing/invoice/invoice.service";
import { CompleteCheckoutDto } from './dto/complete-checkout.dto';
type CheckoutRow = typeof checkouts.$inferSelect;
type CheckoutItemRow = typeof checkoutItems.$inferSelect & {
    image: string | null;
};
type CheckoutWithItems = CheckoutRow & {
    items: CheckoutItemRow[];
};
export declare class CheckoutService {
    private readonly db;
    private readonly cache;
    private readonly audit;
    private readonly cartService;
    private readonly stock;
    private readonly shippingOptions;
    private readonly invoiceService;
    constructor(db: db, cache: CacheService, audit: AuditService, cartService: CartService, stock: InventoryStockService, shippingOptions: ShippingOptionsService, invoiceService: InvoiceService);
    private toMoney;
    private addMoney;
    private computeTotalWeightGrams;
    createFromCart(companyId: string, storeId: string, cartId: string, dto: CreateCheckoutFromCartDto, user?: User, ip?: string, opts?: {
        tx?: any;
    }): Promise<any>;
    syncFromCart(companyId: string, checkoutId: string, user?: User, ip?: string): Promise<any>;
    getCheckout(companyId: string, checkoutId: string): Promise<CheckoutWithItems>;
    listCheckouts(companyId: string, q: ListCheckoutsDto): Promise<{
        rows: {
            [x: string]: any;
        }[];
        count: number;
        limit: number;
        offset: number;
    }>;
    private assertNotExpiredOrThrow;
    private assertMutableStatusOrThrow;
    setShipping(companyId: string, checkoutId: string, dto: SetCheckoutShippingDto, user?: User, ip?: string): Promise<any>;
    setPickup(companyId: string, checkoutId: string, dto: SetCheckoutPickupDto, user?: User, ip?: string): Promise<any>;
    lock(companyId: string, checkoutId: string, user?: User, ip?: string): Promise<any>;
    generateOrderNumber(tx: any, companyId: string): Promise<string>;
    expire(companyId: string, checkoutId: string): Promise<{
        ok: boolean;
    }>;
    private isUniqueViolation;
    complete(companyId: string, checkoutId: string, dto: CompleteCheckoutDto, user?: User, ip?: string): Promise<any>;
    refreshCheckout(companyId: string, checkoutId: string, storeId: string, dto?: Partial<{
        deliveryMethodType: 'shipping' | 'pickup';
        pickupLocationId: string | null;
        shippingAddress: any | null;
        billingAddress: any | null;
        originInventoryLocationId: string | null;
    }>): Promise<{
        refreshed: boolean;
        checkoutId: any;
        cartId: any;
        expiresAt: any;
        previousCheckoutId?: undefined;
    } | {
        refreshed: boolean;
        checkoutId: any;
        cartId: any;
        previousCheckoutId: any;
        expiresAt: any;
    }>;
    private resnapshotCheckoutItemsAndTotalsInTx;
}
export {};
