"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantModule = void 0;
const common_1 = require("@nestjs/common");
const analytics_module_1 = require("../analytics/analytics.module");
const inventory_module_1 = require("../commerce/inventory/inventory.module");
const subscriptions_module_1 = require("../subscriptions/subscriptions.module");
const invoice_module_1 = require("../billing/invoice/invoice.module");
const cart_module_1 = require("../commerce/cart/cart.module");
const loyalty_module_1 = require("../loyalty/loyalty.module");
const campaigns_module_1 = require("../campaigns/campaigns.module");
const customers_module_1 = require("../customers/customers.module");
const cache_module_1 = require("../../infrastructure/cache/cache.module");
const assistant_tools_service_1 = require("./services/assistant-tools.service");
const assistant_chat_service_1 = require("./services/assistant-chat.service");
const assistant_history_service_1 = require("./services/assistant-history.service");
const assistant_log_service_1 = require("./services/assistant-log.service");
let AssistantModule = class AssistantModule {
};
exports.AssistantModule = AssistantModule;
exports.AssistantModule = AssistantModule = __decorate([
    (0, common_1.Module)({
        imports: [
            analytics_module_1.AnalyticsModule,
            inventory_module_1.InventoryModule,
            subscriptions_module_1.SubscriptionsModule,
            invoice_module_1.InvoiceModule,
            cart_module_1.CartModule,
            loyalty_module_1.LoyaltyModule,
            campaigns_module_1.CampaignsModule,
            customers_module_1.CustomersModule,
            cache_module_1.CacheModule,
        ],
        providers: [
            assistant_tools_service_1.AssistantToolsService,
            assistant_chat_service_1.AssistantChatService,
            assistant_history_service_1.AssistantHistoryService,
            assistant_log_service_1.AssistantLogService,
        ],
        exports: [assistant_chat_service_1.AssistantChatService],
    })
], AssistantModule);
//# sourceMappingURL=assistant.module.js.map