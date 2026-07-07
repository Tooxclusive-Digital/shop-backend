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
exports.UnsubscribeController = void 0;
const common_1 = require("@nestjs/common");
const campaign_unsubscribe_service_1 = require("../../../domains/campaigns/services/campaign-unsubscribe.service");
function unsubscribePage(message) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Unsubscribe</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Helvetica Neue,Helvetica,Arial,sans-serif;">
  <div style="max-width:480px;margin:80px auto;background:#ffffff;padding:32px;text-align:center;border-radius:8px;">
    <p style="font-size:16px;color:#111111;margin:0;">${message}</p>
  </div>
</body>
</html>`;
}
let UnsubscribeController = class UnsubscribeController {
    constructor(unsubscribe) {
        this.unsubscribe = unsubscribe;
    }
    async unsubscribeViaGet(token, reply) {
        reply.header('Content-Type', 'text/html; charset=utf-8');
        if (!token) {
            return unsubscribePage('Missing or invalid unsubscribe link.');
        }
        try {
            await this.unsubscribe.unsubscribeByToken(token);
            return unsubscribePage('You have successfully unsubscribed and will no longer receive marketing emails from us.');
        }
        catch {
            return unsubscribePage('This unsubscribe link is invalid or has expired.');
        }
    }
    async unsubscribeViaPost(token) {
        if (!token) {
            return;
        }
        try {
            await this.unsubscribe.unsubscribeByToken(token);
        }
        catch {
        }
    }
};
exports.UnsubscribeController = UnsubscribeController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('token')),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", Promise)
], UnsubscribeController.prototype, "unsubscribeViaGet", null);
__decorate([
    (0, common_1.Post)(),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Query)('token')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", Promise)
], UnsubscribeController.prototype, "unsubscribeViaPost", null);
exports.UnsubscribeController = UnsubscribeController = __decorate([
    (0, common_1.Controller)('unsubscribe'),
    __metadata("design:paramtypes", [campaign_unsubscribe_service_1.CampaignUnsubscribeService])
], UnsubscribeController);
//# sourceMappingURL=unsubscribe.controller.js.map