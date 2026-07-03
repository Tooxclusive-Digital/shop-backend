import { SearchService } from "../../../domains/search/search.service";
import { User } from '../common/types/user.type';
export declare class SearchController {
    private readonly searchService;
    constructor(searchService: SearchService);
    globalSearch(q: string, user: User): Promise<{
        data: {
            orders: never[];
            invoices: never[];
            quotes: never[];
        };
    } | {
        data: {
            orders: {
                id: string;
                number: string;
                customer: any;
                status: string;
            }[];
            invoices: {
                id: string;
                number: string | null;
                customer: any;
                status: "draft" | "paid" | "issued" | "partially_paid" | "void";
            }[];
            quotes: {
                id: string;
                number: string | null;
                customer: string | null;
                status: string;
            }[];
            customers: {
                id: string;
                number: any;
                customer: string | null;
                status: any;
                email: string | null;
            }[];
        };
    }>;
}
