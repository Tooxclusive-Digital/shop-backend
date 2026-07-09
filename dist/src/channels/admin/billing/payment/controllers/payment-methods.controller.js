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
exports.PaymentMethodsController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../../infrastructure/interceptor/base.controller");
const payment_methods_dto_1 = require("../dto/payment-methods.dto");
const payment_methods_service_1 = require("../../../../../domains/billing/payment/services/payment-methods.service");
const jwt_auth_guard_1 = require("../../../common/guards/jwt-auth.guard");
const current_user_decorator_1 = require("../../../common/decorator/current-user.decorator");
let PaymentMethodsController = class PaymentMethodsController extends base_controller_1.BaseController {
    constructor(storeMethods) {
        super();
        this.storeMethods = storeMethods;
    }
    async listStoreMethods(user, storeId) {
        return this.storeMethods.listStoreMethods(user.companyId, storeId);
    }
    async toggleMethod(user, dto) {
        return this.storeMethods.toggle(user.companyId, dto);
    }
    async upsertGateway(user, dto) {
        return this.storeMethods.upsertGateway(user.companyId, dto);
    }
    async upsertBankTransfer(user, dto) {
        return this.storeMethods.upsertBankTransfer(user.companyId, dto);
    }
};
exports.PaymentMethodsController = PaymentMethodsController;
__decorate([
    (0, common_1.Get)('admin/stores/payment-methods'),
    (0, common_1.SetMetadata)('permissions', ['payments.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], PaymentMethodsController.prototype, "listStoreMethods", null);
__decorate([
    (0, common_1.Post)('admin/stores/payment-methods/toggle'),
    (0, common_1.SetMetadata)('permissions', ['payments.write']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, payment_methods_dto_1.ToggleStorePaymentMethodDto]),
    __metadata("design:returntype", Promise)
], PaymentMethodsController.prototype, "toggleMethod", null);
__decorate([
    (0, common_1.Post)('admin/stores/payment-methods/gateway'),
    (0, common_1.SetMetadata)('permissions', ['payments.write']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, payment_methods_dto_1.UpsertGatewayConfigDto]),
    __metadata("design:returntype", Promise)
], PaymentMethodsController.prototype, "upsertGateway", null);
__decorate([
    (0, common_1.Post)('admin/stores/payment-methods/bank-transfer'),
    (0, common_1.SetMetadata)('permissions', ['payments.write']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, payment_methods_dto_1.UpsertBankTransferConfigDto]),
    __metadata("design:returntype", Promise)
], PaymentMethodsController.prototype, "upsertBankTransfer", null);
exports.PaymentMethodsController = PaymentMethodsController = __decorate([
    (0, common_1.Controller)('payments'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __metadata("design:paramtypes", [payment_methods_service_1.PaymentMethodsService])
], PaymentMethodsController);
//# sourceMappingURL=payment-methods.controller.js.map