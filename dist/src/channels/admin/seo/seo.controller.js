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
exports.SeoController = void 0;
const common_1 = require("@nestjs/common");
const throttler_1 = require("@nestjs/throttler");
const base_controller_1 = require("../../../infrastructure/interceptor/base.controller");
const jwt_auth_guard_1 = require("../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../common/decorator/require-plan-feature.decorator");
const seo_generation_service_1 = require("../../../domains/seo-generation/services/seo-generation.service");
const generate_seo_dto_1 = require("../../../domains/seo-generation/dto/generate-seo.dto");
let SeoController = class SeoController extends base_controller_1.BaseController {
    constructor(seoGeneration) {
        super();
        this.seoGeneration = seoGeneration;
    }
    generate(dto) {
        return this.seoGeneration.generate(dto);
    }
};
exports.SeoController = SeoController;
__decorate([
    (0, common_1.Post)('generate'),
    (0, common_1.UseGuards)(throttler_1.ThrottlerGuard),
    (0, throttler_1.Throttle)({ default: { limit: 20, ttl: 60_000 } }),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [generate_seo_dto_1.GenerateSeoDto]),
    __metadata("design:returntype", void 0)
], SeoController.prototype, "generate", null);
exports.SeoController = SeoController = __decorate([
    (0, common_1.Controller)('admin/seo'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('seoGeneration'),
    __metadata("design:paramtypes", [seo_generation_service_1.SeoGenerationService])
], SeoController);
//# sourceMappingURL=seo.controller.js.map