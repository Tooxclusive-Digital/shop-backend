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
exports.DiscountsController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../../common/decorator/require-plan-feature.decorator");
const current_user_decorator_1 = require("../../common/decorator/current-user.decorator");
const discount_codes_service_1 = require("../../../../domains/commerce/discounts/services/discount-codes.service");
const discount_code_dto_1 = require("./dto/discount-code.dto");
let DiscountsController = class DiscountsController extends base_controller_1.BaseController {
    constructor(discountCodes) {
        super();
        this.discountCodes = discountCodes;
    }
    create(user, dto) {
        const { storeId, ...input } = dto;
        return this.discountCodes.create(user.companyId, storeId, input);
    }
    list(user, q) {
        return this.discountCodes.list(user.companyId, q.storeId, {
            status: q.status,
            search: q.search,
        });
    }
    get(user, id, q) {
        return this.discountCodes.getByIdOrThrow(user.companyId, q.storeId, id);
    }
    update(user, id, q, dto) {
        return this.discountCodes.update(user.companyId, q.storeId, id, dto);
    }
    delete(user, id, q) {
        return this.discountCodes.delete(user.companyId, q.storeId, id);
    }
    redemptions(user, id, q) {
        return this.discountCodes.listRedemptions(user.companyId, q.storeId, id);
    }
};
exports.DiscountsController = DiscountsController;
__decorate([
    (0, common_1.Post)(),
    (0, common_1.SetMetadata)('permissions', ['discounts.create']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, discount_code_dto_1.CreateDiscountCodeDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(),
    (0, common_1.SetMetadata)('permissions', ['discounts.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, discount_code_dto_1.ListDiscountCodesDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, common_1.SetMetadata)('permissions', ['discounts.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, discount_code_dto_1.StoreScopedQueryDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "get", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, common_1.SetMetadata)('permissions', ['discounts.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Query)()),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, discount_code_dto_1.StoreScopedQueryDto,
        discount_code_dto_1.UpdateDiscountCodeDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.SetMetadata)('permissions', ['discounts.delete']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, discount_code_dto_1.StoreScopedQueryDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "delete", null);
__decorate([
    (0, common_1.Get)(':id/redemptions'),
    (0, common_1.SetMetadata)('permissions', ['discounts.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, discount_code_dto_1.StoreScopedQueryDto]),
    __metadata("design:returntype", void 0)
], DiscountsController.prototype, "redemptions", null);
exports.DiscountsController = DiscountsController = __decorate([
    (0, common_1.Controller)('discounts'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('discountCodes'),
    __metadata("design:paramtypes", [discount_codes_service_1.DiscountCodesService])
], DiscountsController);
//# sourceMappingURL=discounts.controller.js.map