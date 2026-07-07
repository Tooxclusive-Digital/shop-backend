import { CacheService } from "../../../infrastructure/cache/cache.service";
import type { ChatTurn } from './assistant-chat.service';
export declare class AssistantHistoryService {
    private readonly cache;
    constructor(cache: CacheService);
    private key;
    get(companyId: string, storeId: string, userId: string): Promise<ChatTurn[]>;
    updateFeedback(companyId: string, storeId: string, userId: string, logId: string, rating: 'good' | 'bad' | null): Promise<void>;
    append(companyId: string, storeId: string, userId: string, turns: ChatTurn[]): Promise<ChatTurn[]>;
}
