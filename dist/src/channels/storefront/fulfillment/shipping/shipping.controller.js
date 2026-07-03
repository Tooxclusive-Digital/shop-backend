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
exports.StorefrontShippingController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const shipping_options_service_1 = require("../../../../domains/fulfillment/shipping/services/shipping-options.service");
const current_company_id_decorator_1 = require("../../common/decorators/current-company-id.decorator");
const current_store_decorator_1 = require("../../common/decorators/current-store.decorator");
const storefront_guard_1 = require("../../common/guard/storefront.guard");
let StorefrontShippingController = class StorefrontShippingController extends base_controller_1.BaseController {
    constructor(options) {
        super();
        this.options = options;
    }
    list(companyId, storeId, state) {
        return this.options.listForState(companyId, storeId, state);
    }
};
exports.StorefrontShippingController = StorefrontShippingController;
__decorate([
    (0, common_1.UseGuards)(storefront_guard_1.StorefrontGuard),
    (0, common_1.Get)(''),
    __param(0, (0, current_company_id_decorator_1.CurrentCompanyId)()),
    __param(1, (0, current_store_decorator_1.CurrentStoreId)()),
    __param(2, (0, common_1.Query)('state')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], StorefrontShippingController.prototype, "list", null);
exports.StorefrontShippingController = StorefrontShippingController = __decorate([
    (0, common_1.Controller)('shipping/storefront'),
    __metadata("design:paramtypes", [shipping_options_service_1.ShippingOptionsService])
], StorefrontShippingController);
//# sourceMappingURL=shipping.controller.js.map