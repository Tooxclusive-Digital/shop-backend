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
exports.ShippingController = void 0;
const common_1 = require("@nestjs/common");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const current_user_decorator_1 = require("../../common/decorator/current-user.decorator");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const shipping_options_service_1 = require("../../../../domains/fulfillment/shipping/services/shipping-options.service");
let ShippingController = class ShippingController extends base_controller_1.BaseController {
    constructor(options) {
        super();
        this.options = options;
    }
    listOptions(user, storeId) {
        return this.options.list(user.companyId, storeId);
    }
    createOption(user, body) {
        return this.options.create(user.companyId, body.storeId, body);
    }
    updateOption(user, id, body) {
        return this.options.update(id, user.companyId, body);
    }
    removeOption(user, id) {
        return this.options.remove(id, user.companyId);
    }
    toggleOption(user, id) {
        return this.options.toggle(id, user.companyId);
    }
};
exports.ShippingController = ShippingController;
__decorate([
    (0, common_1.Get)('options'),
    (0, common_1.SetMetadata)('permissions', ['shipping.zones.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('storeId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ShippingController.prototype, "listOptions", null);
__decorate([
    (0, common_1.Post)('options'),
    (0, common_1.SetMetadata)('permissions', ['shipping.zones.create']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], ShippingController.prototype, "createOption", null);
__decorate([
    (0, common_1.Put)('options/:id'),
    (0, common_1.SetMetadata)('permissions', ['shipping.zones.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], ShippingController.prototype, "updateOption", null);
__decorate([
    (0, common_1.Delete)('options/:id'),
    (0, common_1.SetMetadata)('permissions', ['shipping.zones.delete']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ShippingController.prototype, "removeOption", null);
__decorate([
    (0, common_1.Patch)('options/:id/toggle'),
    (0, common_1.SetMetadata)('permissions', ['shipping.zones.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], ShippingController.prototype, "toggleOption", null);
exports.ShippingController = ShippingController = __decorate([
    (0, common_1.Controller)('shipping'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    __metadata("design:paramtypes", [shipping_options_service_1.ShippingOptionsService])
], ShippingController);
//# sourceMappingURL=shipping.controller.js.map