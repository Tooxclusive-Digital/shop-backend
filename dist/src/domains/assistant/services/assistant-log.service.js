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
var AssistantLogService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantLogService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const cache_service_1 = require("../../../infrastructure/cache/cache.service");
const GOOD_EXAMPLES_LIMIT = 20;
const GOOD_EXAMPLES_TTL_SECONDS = 12 * 60 * 60;
let AssistantLogService = AssistantLogService_1 = class AssistantLogService {
    constructor(db, cache) {
        this.db = db;
        this.cache = cache;
        this.logger = new common_1.Logger(AssistantLogService_1.name);
    }
    async log(entry) {
        try {
            const [row] = await this.db
                .insert(schema_1.assistantLogs)
                .values({
                companyId: entry.companyId,
                storeId: entry.storeId,
                userId: entry.userId,
                userMessage: entry.userMessage,
                assistantReply: entry.assistantReply,
                toolCalls: entry.toolCalls,
                model: entry.model,
                latencyMs: entry.latencyMs,
            })
                .returning({ id: schema_1.assistantLogs.id });
            return row?.id ?? null;
        }
        catch (err) {
            this.logger.warn(`Failed to write assistant log: ${err instanceof Error ? err.message : err}`);
            return null;
        }
    }
    async rate(companyId, logId, rating) {
        const result = await this.db
            .update(schema_1.assistantLogs)
            .set({ rating, reviewedAt: new Date() })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.assistantLogs.id, logId), (0, drizzle_orm_1.eq)(schema_1.assistantLogs.companyId, companyId)))
            .returning({ id: schema_1.assistantLogs.id });
        return result.length > 0;
    }
    async getGoodExamples(companyId) {
        const cacheKey = `assistant:good-examples:${companyId}`;
        const cached = await this.cache.get(cacheKey);
        if (cached)
            return cached;
        const rows = await this.db
            .select({
            userMessage: schema_1.assistantLogs.userMessage,
            assistantReply: schema_1.assistantLogs.assistantReply,
        })
            .from(schema_1.assistantLogs)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.assistantLogs.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.assistantLogs.rating, 'good')))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.assistantLogs.reviewedAt))
            .limit(GOOD_EXAMPLES_LIMIT)
            .execute();
        await this.cache.set(cacheKey, rows, {
            ttlSeconds: GOOD_EXAMPLES_TTL_SECONDS,
        });
        return rows;
    }
};
exports.AssistantLogService = AssistantLogService;
exports.AssistantLogService = AssistantLogService = AssistantLogService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, cache_service_1.CacheService])
], AssistantLogService);
//# sourceMappingURL=assistant-log.service.js.map