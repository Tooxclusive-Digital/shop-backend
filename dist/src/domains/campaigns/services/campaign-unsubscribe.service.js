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
exports.CampaignUnsubscribeService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const jwt_1 = require("@nestjs/jwt");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
let CampaignUnsubscribeService = class CampaignUnsubscribeService {
    constructor(db, jwtService, configService) {
        this.db = db;
        this.jwtService = jwtService;
        this.configService = configService;
    }
    generateToken(companyId, email) {
        const payload = {
            companyId,
            email: email.toLowerCase().trim(),
        };
        return this.jwtService.sign(payload, { expiresIn: '2y' });
    }
    buildUnsubscribeUrl(companyId, email) {
        const apiUrl = this.configService.get('API_URL');
        const token = this.generateToken(companyId, email);
        return `${apiUrl}/api/unsubscribe?token=${encodeURIComponent(token)}`;
    }
    verifyToken(token) {
        try {
            return this.jwtService.verify(token);
        }
        catch {
            throw new common_1.BadRequestException('Invalid or expired unsubscribe link.');
        }
    }
    async unsubscribeByToken(token) {
        const { companyId, email } = this.verifyToken(token);
        await this.db
            .update(schema_1.subscribers)
            .set({ status: 'unsubscribed', updatedAt: new Date() })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.subscribers.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.subscribers.email, email)))
            .execute();
        await this.db
            .update(schema_1.customers)
            .set({ marketingOptIn: false, updatedAt: new Date() })
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.customers.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.customers.billingEmail, email)))
            .execute();
        return { email };
    }
};
exports.CampaignUnsubscribeService = CampaignUnsubscribeService;
exports.CampaignUnsubscribeService = CampaignUnsubscribeService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, jwt_1.JwtService,
        config_1.ConfigService])
], CampaignUnsubscribeService);
//# sourceMappingURL=campaign-unsubscribe.service.js.map