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
exports.OrdersController = void 0;
const common_1 = require("@nestjs/common");
const list_orders_dto_1 = require("./dto/list-orders.dto");
const base_controller_1 = require("../../../../infrastructure/interceptor/base.controller");
const update_manual_order_item_dto_1 = require("./dto/update-manual-order-item.dto");
const add_manual_order_item_dto_1 = require("./dto/add-manual-order-item.dto");
const create_manual_order_dto_1 = require("./dto/create-manual-order.dto");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const plan_guard_1 = require("../../common/guards/plan.guard");
const require_plan_feature_decorator_1 = require("../../common/decorator/require-plan-feature.decorator");
const orders_service_1 = require("../../../../domains/commerce/orders/orders.service");
const manual_orders_service_1 = require("../../../../domains/commerce/orders/manual-orders.service");
const current_user_decorator_1 = require("../../common/decorator/current-user.decorator");
const order_dispatch_service_1 = require("../../../../domains/commerce/orders/order-dispatch.service");
const request_dispatch_dto_1 = require("./dto/request-dispatch.dto");
const pos_service_1 = require("../../../../domains/commerce/orders/pos.service");
const pos_checkout_dto_1 = require("./dto/pos-checkout.dto");
let OrdersController = class OrdersController extends base_controller_1.BaseController {
    constructor(orders, manualOrdersService, dispatch, posService) {
        super();
        this.orders = orders;
        this.manualOrdersService = manualOrdersService;
        this.dispatch = dispatch;
        this.posService = posService;
    }
    list(user, q) {
        return this.orders.listOrders(user.companyId, q);
    }
    listDispatches(user, storeId, status) {
        return this.dispatch.listDispatches(user.companyId, storeId, status);
    }
    async checkStock(orderId, user) {
        return this.manualOrdersService.checkStockAvailability(user.companyId, orderId);
    }
    async checkout(user, dto) {
        return this.posService.checkout(user.companyId, dto, user);
    }
    get(user, id) {
        return this.orders.getOrder(user.companyId, id);
    }
    getDispatch(user, id) {
        return this.dispatch.getDispatch(user.companyId, id);
    }
    pay(user, id) {
        return this.orders.markPaid(user.companyId, id, user, undefined);
    }
    recordPayment(user, id, dto) {
        return this.orders.recordPayment(user.companyId, id, dto, user.id);
    }
    fulfill(user, id, ip) {
        return this.orders.fulfillOrder(user.companyId, id, user, ip);
    }
    cancel(user, id, ip, body) {
        return this.orders.cancel(user.companyId, id, user, ip, body);
    }
    convertToLayBuy(user, id, ip) {
        return this.orders.convertToLayBuy(user.companyId, id, user, ip);
    }
    async updateCustomerAndShipping(user, orderId, dto, ip) {
        const result = await this.orders.updateCustomerAndShipping(user.companyId, orderId, dto, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, orderId);
        return result;
    }
    async updateShippingFee(user, id, body, ip) {
        const result = await this.orders.updateShippingFee(user.companyId, id, body.amount, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id);
        return result;
    }
    requestDispatch(user, id, ip, dto) {
        return this.dispatch.requestDispatch(user.companyId, dto.storeId, id, { id: user.id, ip }, dto.note);
    }
    confirmDispatch(user, id, ip, dto) {
        return this.dispatch.confirmDispatch(user.companyId, dto.storeId, id, { id: user.id, ip }, dto.note);
    }
    cancelDispatch(user, id, ip, dto) {
        return this.dispatch.cancelDispatch(user.companyId, id, { id: user.id, ip }, dto.note);
    }
    createManualOrder(user, dto, ip) {
        return this.manualOrdersService.createManualOrder(user.companyId, dto, user, ip);
    }
    async addItem(user, dto, ip) {
        const item = await this.manualOrdersService.addItem(user.companyId, dto, false, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, dto.orderId);
        return item;
    }
    async applyDiscount(user, id, body, ip) {
        const result = await this.manualOrdersService.applyDiscount(user.companyId, id, body, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id);
        return result;
    }
    async removeDiscount(user, id, ip) {
        const result = await this.manualOrdersService.removeDiscount(user.companyId, id, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id);
        return result;
    }
    async updateOrderItem(user, id, itemId, body, ip) {
        await this.manualOrdersService.updateItem(user.companyId, { orderId: id, itemId, ...body }, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id);
        return { ok: true };
    }
    async removeOrderItem(user, id, itemId, ip) {
        await this.manualOrdersService.removeItem(user.companyId, id, itemId, user, ip);
        await this.manualOrdersService.syncInvoiceAfterItems(user.companyId, id);
        return { ok: true };
    }
    updateItem(user, itemId, dto, ip) {
        return this.manualOrdersService.updateItem(user.companyId, { ...dto, itemId }, user, ip);
    }
    async deleteManual(user, orderId, ip) {
        return this.manualOrdersService.deleteManualOrder(user.companyId, orderId, user, ip);
    }
    async submitForPayment(user, orderId, ip) {
        return this.manualOrdersService.submitForPayment(user.companyId, orderId, user, ip);
    }
};
exports.OrdersController = OrdersController;
__decorate([
    (0, common_1.Get)(),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, list_orders_dto_1.ListOrdersDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('dispatches'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('storeId')),
    __param(2, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "listDispatches", null);
__decorate([
    (0, common_1.Get)('manual/:orderId/stock-check'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.create']),
    __param(0, (0, common_1.Param)('orderId')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "checkStock", null);
__decorate([
    (0, common_1.Post)('pos-checkout'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, pos_checkout_dto_1.POSCheckoutDto]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "checkout", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "get", null);
__decorate([
    (0, common_1.Get)(':id/dispatch'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "getDispatch", null);
__decorate([
    (0, common_1.Post)(':id/pay'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "pay", null);
__decorate([
    (0, common_1.Post)(':id/record-payment'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "recordPayment", null);
__decorate([
    (0, common_1.Post)(':id/fulfill'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "fulfill", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "cancel", null);
__decorate([
    (0, common_1.Patch)(':id/lay-buy'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "convertToLayBuy", null);
__decorate([
    (0, common_1.Patch)(':orderId/customer-shipping'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('orderId')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "updateCustomerAndShipping", null);
__decorate([
    (0, common_1.Patch)(':id/shipping-fee'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "updateShippingFee", null);
__decorate([
    (0, common_1.Post)(':id/request-dispatch'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, request_dispatch_dto_1.RequestDispatchDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "requestDispatch", null);
__decorate([
    (0, common_1.Post)(':id/confirm-dispatch'),
    (0, common_1.SetMetadata)('permissions', ['orders.read']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, request_dispatch_dto_1.ConfirmDispatchDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "confirmDispatch", null);
__decorate([
    (0, common_1.Post)(':id/cancel-dispatch'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, request_dispatch_dto_1.CancelDispatchDto]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "cancelDispatch", null);
__decorate([
    (0, common_1.Post)('manual'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.create']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, create_manual_order_dto_1.CreateManualOrderDto, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "createManualOrder", null);
__decorate([
    (0, common_1.Post)('manual/items'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.edit']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, add_manual_order_item_dto_1.AddManualOrderItemDto, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "addItem", null);
__decorate([
    (0, common_1.Post)(':id/discount'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "applyDiscount", null);
__decorate([
    (0, common_1.Delete)(':id/discount'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "removeDiscount", null);
__decorate([
    (0, common_1.Patch)(':id/items/:itemId'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Param)('itemId')),
    __param(3, (0, common_1.Body)()),
    __param(4, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "updateOrderItem", null);
__decorate([
    (0, common_1.Delete)(':id/items/:itemId'),
    (0, common_1.SetMetadata)('permissions', ['orders.update']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id')),
    __param(2, (0, common_1.Param)('itemId')),
    __param(3, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "removeOrderItem", null);
__decorate([
    (0, common_1.Patch)('manual/items/:itemId'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.edit']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('itemId')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, update_manual_order_item_dto_1.UpdateManualOrderItemDto, String]),
    __metadata("design:returntype", void 0)
], OrdersController.prototype, "updateItem", null);
__decorate([
    (0, common_1.Delete)('manual/:orderId'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.delete']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('orderId')),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "deleteManual", null);
__decorate([
    (0, common_1.Patch)('manual/:orderId/submit-for-payment'),
    (0, common_1.SetMetadata)('permissions', ['orders.manual.edit']),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('orderId')),
    __param(2, (0, common_1.Ip)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], OrdersController.prototype, "submitForPayment", null);
exports.OrdersController = OrdersController = __decorate([
    (0, common_1.Controller)('orders'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, plan_guard_1.PlanGuard),
    (0, require_plan_feature_decorator_1.RequirePlanFeature)('orders'),
    __metadata("design:paramtypes", [orders_service_1.OrdersService,
        manual_orders_service_1.ManualOrdersService,
        order_dispatch_service_1.OrderDispatchService,
        pos_service_1.POSService])
], OrdersController);
//# sourceMappingURL=orders.controller.js.map