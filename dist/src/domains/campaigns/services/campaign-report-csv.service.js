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
exports.CampaignReportCsvService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../infrastructure/drizzle/schema");
let CampaignReportCsvService = class CampaignReportCsvService {
    constructor(db) {
        this.db = db;
    }
    async generateCsv(params) {
        const { companyId, campaignId } = params;
        const [campaign] = await this.db
            .select()
            .from(schema_1.campaigns)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.campaigns.id, campaignId), (0, drizzle_orm_1.eq)(schema_1.campaigns.companyId, companyId)))
            .execute();
        if (!campaign)
            throw new common_1.BadRequestException('Campaign not found');
        if (campaign.status !== 'sent') {
            throw new common_1.BadRequestException('Report is only available once a campaign has been sent');
        }
        const events = await this.db
            .select({
            recipientEmail: schema_1.campaignEvents.recipientEmail,
            eventType: schema_1.campaignEvents.eventType,
            clickedUrl: schema_1.campaignEvents.clickedUrl,
            createdAt: schema_1.campaignEvents.createdAt,
        })
            .from(schema_1.campaignEvents)
            .where((0, drizzle_orm_1.eq)(schema_1.campaignEvents.campaignId, campaignId))
            .orderBy((0, drizzle_orm_1.asc)(schema_1.campaignEvents.createdAt))
            .execute();
        const header = [
            'Recipient Email',
            'Event Type',
            'Clicked URL',
            'Timestamp (UTC)',
        ];
        const rows = events.map((e) => [
            e.recipientEmail,
            e.eventType,
            e.clickedUrl ?? '',
            new Date(e.createdAt).toISOString(),
        ]);
        const csv = [header, ...rows]
            .map((row) => row.map(csvEscape).join(','))
            .join('\r\n');
        const safeSubject = campaign.subject.replace(/[^\w-]+/g, '-').slice(0, 60);
        return {
            csv,
            fileName: `campaign-report__${safeSubject}.csv`,
        };
    }
};
exports.CampaignReportCsvService = CampaignReportCsvService;
exports.CampaignReportCsvService = CampaignReportCsvService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object])
], CampaignReportCsvService);
function csvEscape(value) {
    const str = String(value ?? '');
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}
//# sourceMappingURL=campaign-report-csv.service.js.map