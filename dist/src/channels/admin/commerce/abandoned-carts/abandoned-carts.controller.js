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
exports.AbandonedCartsController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../../common/decorator/require-plan-feature.decorator");
const current_user_decorator_1 = require("../../common/decorator/current-user.decorator");
const abandoned_cart_service_1 = require("../../../../domains/commerce/cart/services/abandoned-cart.service");
const list_abandoned_carts_dto_1 = require("./dto/list-abandoned-carts.dto");
let AbandonedCartsController = class AbandonedCartsController extends base_controller_1.BaseController {
    constructor(abandonedCart) {
        super();
        this.abandonedCart = abandonedCart;
    }
    list(user, dto) {
        return this.abandonedCart.listAbandonedCarts(user.companyId, dto);
    }
    detail(user, id) {
        return this.abandonedCart.getAbandonedCart(user.companyId, id);
    }
    sendRecovery(user, id) {
        return this.abandonedCart.sendRecovery(user.companyId, id);
    }
};
exports.AbandonedCartsController = AbandonedCartsController;
__decorate([
    (0, common_1.Get)(),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, list_abandoned_carts_dto_1.ListAbandonedCartsDto]),
    __metadata("design:returntype", void 0)
], AbandonedCartsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AbandonedCartsController.prototype, "detail", null);
__decorate([
    (0, common_1.Post)(':id/send-recovery'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], AbandonedCartsController.prototype, "sendRecovery", null);
exports.AbandonedCartsController = AbandonedCartsController = __decorate([
    (0, common_1.Controller)('admin/abandoned-carts'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('abandonedCarts'),
    __metadata("design:paramtypes", [abandoned_cart_service_1.AbandonedCartService])
], AbandonedCartsController);
//# sourceMappingURL=abandoned-carts.controller.js.map