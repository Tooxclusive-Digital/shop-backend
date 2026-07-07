import { ConfigService } from '@nestjs/config';
import { AssistantToolsService } from './assistant-tools.service';
import { AssistantHistoryService } from './assistant-history.service';
import { AssistantLogService } from './assistant-log.service';
export type ChatTurn = {
    role: 'user' | 'assistant';
    content: string;
    logId?: string | null;
    feedback?: 'good' | 'bad' | null;
};
export declare class AssistantChatService {
    private readonly config;
    private readonly tools;
    private readonly history;
    private readonly log;
    private readonly logger;
    private readonly client;
    private readonly model;
    constructor(config: ConfigService, tools: AssistantToolsService, history: AssistantHistoryService, log: AssistantLogService);
    getHistory(companyId: string, storeId: string, userId: string): Promise<ChatTurn[]>;
    private prepareFinalCall;
    private finish;
    chat(companyId: string, storeId: string, userId: string, userMessage: string): Promise<{
        message: string;
        logId: string | null;
    }>;
    chatStream(companyId: string, storeId: string, userId: string, userMessage: string): AsyncGenerator<{
        token?: string;
        correctedMessage?: string;
        logId?: string | null;
    }>;
    rateMessage(companyId: string, storeId: string, userId: string, logId: string, rating: 'good' | 'bad'): Promise<boolean>;
}
