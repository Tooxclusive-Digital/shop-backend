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
exports.LoyaltyController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../infrastructure/interceptor/base.controller");
const jwt_auth_guard_1 = require("../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../common/decorator/require-plan-feature.decorator");
const current_user_decorator_1 = require("../common/decorator/current-user.decorator");
const loyalty_service_1 = require("../../../domains/loyalty/loyalty.service");
const loyalty_dto_1 = require("./dto/loyalty.dto");
let LoyaltyController = class LoyaltyController extends base_controller_1.BaseController {
    constructor(loyalty) {
        super();
        this.loyalty = loyalty;
    }
    getSettings(user) {
        return this.loyalty.getSettings(user.companyId);
    }
    upsertSettings(user, dto) {
        return this.loyalty.upsertSettings(user.companyId, dto);
    }
    topCustomers(user) {
        return this.loyalty.getTopCustomers(user.companyId);
    }
    getBalance(user, customerId) {
        return this.loyalty.getBalance(user.companyId, customerId);
    }
    getLedger(user, customerId, dto) {
        return this.loyalty.getLedger(user.companyId, customerId, dto);
    }
    adjustPoints(user, customerId, dto) {
        return this.loyalty.adjustPoints(user.companyId, customerId, dto.delta, dto.note);
    }
    redeemPoints(user, dto) {
        return this.loyalty.redeemPoints(user.companyId, dto.customerId, dto.orderId, dto.points);
    }
};
exports.LoyaltyController = LoyaltyController;
__decorate([
    (0, common_1.Get)('settings'),
    (0, common_1.SetMetadata)('permissions', ['settings.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "getSettings", null);
__decorate([
    (0, common_1.Put)('settings'),
    (0, common_1.SetMetadata)('permissions', ['customers.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, loyalty_dto_1.UpsertLoyaltySettingsDto]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "upsertSettings", null);
__decorate([
    (0, common_1.Get)('top-customers'),
    (0, common_1.SetMetadata)('permissions', ['customers.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "topCustomers", null);
__decorate([
    (0, common_1.Get)('customers/:customerId/balance'),
    (0, common_1.SetMetadata)('permissions', ['customers.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('customerId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "getBalance", null);
__decorate([
    (0, common_1.Get)('customers/:customerId/ledger'),
    (0, common_1.SetMetadata)('permissions', ['customers.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('customerId')),
    __param(2, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, loyalty_dto_1.GetLedgerDto]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "getLedger", null);
__decorate([
    (0, common_1.Post)('customers/:customerId/adjust'),
    (0, common_1.SetMetadata)('permissions', ['customers.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('customerId')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, loyalty_dto_1.AdjustPointsDto]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "adjustPoints", null);
__decorate([
    (0, common_1.Post)('redeem'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, loyalty_dto_1.RedeemPointsDto]),
    __metadata("design:returntype", void 0)
], LoyaltyController.prototype, "redeemPoints", null);
exports.LoyaltyController = LoyaltyController = __decorate([
    (0, common_1.Controller)('admin/loyalty'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('loyaltyProgram'),
    __metadata("design:paramtypes", [loyalty_service_1.LoyaltyService])
], LoyaltyController);
//# sourceMappingURL=loyalty.controller.js.map