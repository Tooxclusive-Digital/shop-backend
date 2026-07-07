"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantController = void 0;
const common_1 = require("@nestjs/common");
const throttler_1 = require("@nestjs/throttler");
const base_controller_1 = require("../../../infrastructure/interceptor/base.controller");
const jwt_auth_guard_1 = require("../common/guards/jwt-auth.guard");
const current_user_decorator_1 = require("../common/decorator/current-user.decorator");
const assistant_chat_service_1 = require("../../../domains/assistant/services/assistant-chat.service");
const chat_message_dto_1 = require("../../../domains/assistant/dto/chat-message.dto");
const history_query_dto_1 = require("../../../domains/assistant/dto/history-query.dto");
const is_allowed_origin_1 = require("../../../infrastructure/cors/is-allowed-origin");
const rate_message_dto_1 = require("../../../domains/assistant/dto/rate-message.dto");
let AssistantController = class AssistantController extends base_controller_1.BaseController {
    constructor(assistantChat) {
        super();
        this.assistantChat = assistantChat;
    }
    getHistory(user, query) {
        return this.assistantChat.getHistory(user.companyId, query.storeId, user.id);
    }
    chat(user, dto) {
        return this.assistantChat.chat(user.companyId, dto.storeId, user.id, dto.message);
    }
    async rateMessage(user, dto) {
        const ok = await this.assistantChat.rateMessage(user.companyId, dto.storeId, user.id, dto.logId, dto.rating);
        return { success: ok };
    }
    async chatStream(user, dto, reply) {
        const origin = reply.request.headers.origin;
        if (origin && (0, is_allowed_origin_1.isAllowedOrigin)(origin)) {
            reply.raw.setHeader('Access-Control-Allow-Origin', origin);
            reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
            reply.raw.setHeader('Vary', 'Origin');
        }
        reply.raw.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
        });
        try {
            for await (const event of this.assistantChat.chatStream(user.companyId, dto.storeId, user.id, dto.message)) {
                reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
            }
            reply.raw.write('data: [DONE]\n\n');
        }
        catch (err) {
            reply.raw.write(`data: ${JSON.stringify({ error: err instanceof Error ? err.message : 'stream failed' })}\n\n`);
        }
        finally {
            reply.raw.end();
        }
    }
};
exports.AssistantController = AssistantController;
__decorate([
    (0, common_1.Get)('history'),
    (0, common_1.SetMetadata)('permissions', ['analytics.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, history_query_dto_1.HistoryQueryDto]),
    __metadata("design:returntype", void 0)
], AssistantController.prototype, "getHistory", null);
__decorate([
    (0, common_1.Post)('chat'),
    (0, common_1.SetMetadata)('permissions', ['analytics.read']),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)({ default: { limit: 10, ttl: 60_000 } }),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, chat_message_dto_1.ChatMessageDto]),
    __metadata("design:returntype", void 0)
], AssistantController.prototype, "chat", null);
__decorate([
    (0, common_1.Post)('feedback'),
    (0, common_1.SetMetadata)('permissions', ['analytics.read']),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)({ default: { limit: 20, ttl: 60_000 } }),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, rate_message_dto_1.RateMessageDto]),
    __metadata("design:returntype", Promise)
], AssistantController.prototype, "rateMessage", null);
__decorate([
    (0, common_1.Post)('chat/stream'),
    (0, common_1.SetMetadata)('permissions', ['analytics.read']),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)({ default: { limit: 10, ttl: 60_000 } }),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, chat_message_dto_1.ChatMessageDto, Object]),
    __metadata("design:returntype", Promise)
], AssistantController.prototype, "chatStream", null);
exports.AssistantController = AssistantController = __decorate([
    (0, common_1.Controller)('admin/assistant'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __metadata("design:paramtypes", [assistant_chat_service_1.AssistantChatService])
], AssistantController);
//# sourceMappingURL=assistant.controller.js.map