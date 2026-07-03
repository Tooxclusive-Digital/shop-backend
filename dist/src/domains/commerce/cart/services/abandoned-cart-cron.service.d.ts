import { AbandonedCartService } from './abandoned-cart.service';
export declare class AbandonedCartCronService {
    private readonly abandonedCart;
    private readonly logger;
    constructor(abandonedCart: AbandonedCartService);
    runAbandonedCartCheck(): Promise<void>;
}
