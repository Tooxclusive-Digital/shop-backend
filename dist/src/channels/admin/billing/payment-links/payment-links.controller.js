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
exports.PaymentLinksController = void 0;
const common_1 = require("@nestjs/common");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../../common/decorator/require-plan-feature.decorator");
const current_user_decorator_1 = require("../../common/decorator/current-user.decorator");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const payment_links_service_1 = require("../../../../domains/billing/payment-links/payment-links.service");
const payment_links_dto_1 = require("./dto/payment-links.dto");
let PaymentLinksController = class PaymentLinksController extends base_controller_1.BaseController {
    constructor(paymentLinks) {
        super();
        this.paymentLinks = paymentLinks;
    }
    create(user, dto) {
        return this.paymentLinks.create(user.companyId, user.id, dto);
    }
    list(user, storeId) {
        return this.paymentLinks.list(user.companyId, storeId);
    }
    get(user, id) {
        return this.paymentLinks.getById(user.companyId, id);
    }
    update(user, id, dto) {
        return this.paymentLinks.update(user.companyId, id, dto);
    }
    remove(user, id) {
        return this.paymentLinks.delete(user.companyId, id);
    }
};
exports.PaymentLinksController = PaymentLinksController;
__decorate([
    (0, common_1.Post)(),
    (0, common_1.SetMetadata)('permissions', ['orders.create']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, payment_links_dto_1.CreatePaymentLinkDto]),
    __metadata("design:returntype", void 0)
], PaymentLinksController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PaymentLinksController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PaymentLinksController.prototype, "get", null);
__decorate([
    (0, common_1.Patch)(':id'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, payment_links_dto_1.UpdatePaymentLinkDto]),
    __metadata("design:returntype", void 0)
], PaymentLinksController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    (0, common_1.SetMetadata)('permissions', ['orders.delete']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], PaymentLinksController.prototype, "remove", null);
exports.PaymentLinksController = PaymentLinksController = __decorate([
    (0, common_1.Controller)('payment-links'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('paymentLinks'),
    __metadata("design:paramtypes", [payment_links_service_1.PaymentLinksService])
], PaymentLinksController);
//# sourceMappingURL=payment-links.controller.js.map