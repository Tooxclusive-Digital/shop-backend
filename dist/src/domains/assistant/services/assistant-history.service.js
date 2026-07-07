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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantHistoryService = void 0;
const common_1 = require("@nestjs/common");
const cache_service_1 = require("../../../infrastructure/cache/cache.service");
const HISTORY_TTL_SECONDS = 24 * 60 * 60;
const MAX_STORED_TURNS = 40;
let AssistantHistoryService = class AssistantHistoryService {
    constructor(cache) {
        this.cache = cache;
    }
    key(companyId, storeId, userId) {
        return `assistant:history:${companyId}:${storeId}:${userId}`;
    }
    async get(companyId, storeId, userId) {
        const history = await this.cache.get(this.key(companyId, storeId, userId));
        return history ?? [];
    }
    async updateFeedback(companyId, storeId, userId, logId, rating) {
        const existing = await this.get(companyId, storeId, userId);
        const next = existing.map((turn) => turn.logId === logId ? { ...turn, feedback: rating } : turn);
        await this.cache.set(this.key(companyId, storeId, userId), next, {
            ttlSeconds: HISTORY_TTL_SECONDS,
        });
    }
    async append(companyId, storeId, userId, turns) {
        const existing = await this.get(companyId, storeId, userId);
        const next = [...existing, ...turns].slice(-MAX_STORED_TURNS);
        await this.cache.set(this.key(companyId, storeId, userId), next, {
            ttlSeconds: HISTORY_TTL_SECONDS,
        });
        return next;
    }
};
exports.AssistantHistoryService = AssistantHistoryService;
exports.AssistantHistoryService = AssistantHistoryService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [cache_service_1.CacheService])
], AssistantHistoryService);
//# sourceMappingURL=assistant-history.service.js.map