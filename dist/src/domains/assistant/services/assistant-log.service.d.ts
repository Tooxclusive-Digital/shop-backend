import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { CacheService } from "../../../infrastructure/cache/cache.service";
export type LoggedToolCall = {
    name: string;
    args: Record<string, unknown>;
    result: unknown;
};
export type AssistantLogEntry = {
    companyId: string;
    storeId: string;
    userId: string;
    userMessage: string;
    assistantReply: string;
    toolCalls: LoggedToolCall[] | null;
    model: string;
    latencyMs: number;
};
export type GoodExample = {
    userMessage: string;
    assistantReply: string;
};
export declare class AssistantLogService {
    private readonly db;
    private readonly cache;
    private readonly logger;
    constructor(db: db, cache: CacheService);
    log(entry: AssistantLogEntry): Promise<string | null>;
    rate(companyId: string, logId: string, rating: 'good' | 'bad'): Promise<boolean>;
    getGoodExamples(companyId: string): Promise<GoodExample[]>;
}
