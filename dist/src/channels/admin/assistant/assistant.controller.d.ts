import type { FastifyReply } from 'fastify';
import { BaseController } from "../../../infrastructure/interceptor/base.controller";
import { User } from '../common/types/user.type';
import { AssistantChatService } from "../../../domains/assistant/services/assistant-chat.service";
import { ChatMessageDto } from "../../../domains/assistant/dto/chat-message.dto";
import { HistoryQueryDto } from "../../../domains/assistant/dto/history-query.dto";
import { RateMessageDto } from "../../../domains/assistant/dto/rate-message.dto";
export declare class AssistantController extends BaseController {
    private readonly assistantChat;
    constructor(assistantChat: AssistantChatService);
    getHistory(user: User, query: HistoryQueryDto): Promise<import("src/domains/assistant/services/assistant-chat.service").ChatTurn[]>;
    chat(user: User, dto: ChatMessageDto): Promise<{
        message: string;
        logId: string | null;
    }>;
    rateMessage(user: User, dto: RateMessageDto): Promise<{
        success: boolean;
    }>;
    chatStream(user: User, dto: ChatMessageDto, reply: FastifyReply): Promise<void>;
}
