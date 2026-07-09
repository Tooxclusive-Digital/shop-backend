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
exports.CampaignReportPdfService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const playwright_chromium_1 = require("playwright-chromium");
const drizzle_module_1 = require("../../../infrastructure/drizzle/drizzle.module");
const aws_service_1 = require("../../../infrastructure/aws/aws.service");
const schema_1 = require("../../../infrastructure/drizzle/schema");
const renderOfferLetter_1 = require("../../../common/utils/renderOfferLetter");
let CampaignReportPdfService = class CampaignReportPdfService {
    constructor(db, awsService) {
        this.db = db;
        this.awsService = awsService;
        this.DEFAULT_LOGO_URL = 'https://your-public-cdn.com/assets/invoice-default-logo.png';
    }
    async generateAndUploadReport(params) {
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
        const [bounced, complained, topLinks] = await Promise.all([
            this.countEvents(campaignId, 'bounced'),
            this.countEvents(campaignId, 'complained'),
            this.topClickedLinks(campaignId),
        ]);
        const branding = await this.getBranding(campaign.companyId, campaign.storeId);
        const normalizedBranding = this.normalizeBranding(branding);
        const sent = campaign.sentCount ?? 0;
        const pct = (n) => sent > 0 ? Math.round((n / sent) * 1000) / 10 : 0;
        const data = {
            campaign: {
                subject: campaign.subject,
                sentAt: campaign.sentAt
                    ? new Date(campaign.sentAt).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                    })
                    : '—',
            },
            supplier: {
                name: normalizedBranding.supplierName ?? 'Your Company',
            },
            branding: {
                logoUrl: normalizedBranding.logoUrl,
            },
            stats: {
                sent,
                opens: campaign.openCount ?? 0,
                openRate: pct(campaign.openCount ?? 0),
                clicks: campaign.clickCount ?? 0,
                clickRate: pct(campaign.clickCount ?? 0),
                unsubscribed: campaign.unsubscribeCount ?? 0,
                unsubscribeRate: pct(campaign.unsubscribeCount ?? 0),
                bounced,
                bounceRate: pct(bounced),
                complained,
            },
            topLinks,
        };
        const html = (0, renderOfferLetter_1.wrapInHtml)(this.renderReportTemplate(data));
        const pdfBuffer = await this.htmlToPdf(html);
        const safeSubject = campaign.subject.replace(/[^\w-]+/g, '-').slice(0, 60);
        const key = `company-${companyId}/campaigns/${campaignId}/report__${safeSubject}.pdf`;
        const uploaded = await this.awsService.uploadPublicPdf({ key, pdfBuffer });
        return {
            pdfUrl: uploaded.url,
            fileName: `campaign-report__${safeSubject}.pdf`,
        };
    }
    async countEvents(campaignId, eventType) {
        const [row] = await this.db
            .select({
            count: (0, drizzle_orm_1.sql) `count(distinct ${schema_1.campaignEvents.recipientEmail})`,
        })
            .from(schema_1.campaignEvents)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.campaignEvents.campaignId, campaignId), (0, drizzle_orm_1.eq)(schema_1.campaignEvents.eventType, eventType)))
            .execute();
        return Number(row?.count ?? 0);
    }
    async topClickedLinks(campaignId) {
        const rows = await this.db
            .select({
            url: schema_1.campaignEvents.clickedUrl,
            count: (0, drizzle_orm_1.sql) `count(*)`,
        })
            .from(schema_1.campaignEvents)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.campaignEvents.campaignId, campaignId), (0, drizzle_orm_1.eq)(schema_1.campaignEvents.eventType, 'clicked')))
            .groupBy(schema_1.campaignEvents.clickedUrl)
            .orderBy((0, drizzle_orm_1.desc)((0, drizzle_orm_1.sql) `count(*)`))
            .limit(10)
            .execute();
        return rows
            .filter((r) => !!r.url)
            .map((r) => ({ url: r.url, count: Number(r.count) }));
    }
    renderReportTemplate(data) {
        const statCard = (label, value, sub) => `
      <div style="flex:1; min-width:0; padding:16px; background:#f9f9f9; border-radius:8px;">
        <div style="font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px; margin-bottom:6px;">${label}</div>
        <div style="font-size:22px; font-weight:700; color:#111;">${value}</div>
        ${sub ? `<div style="font-size:11px; color:#666; margin-top:2px;">${sub}</div>` : ''}
      </div>`;
        return `
<div style="padding: 0 10px; font-size: 13px; color: #222;">

<div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:36px;">
  <div>
    ${data.branding.logoUrl ? `<img src="${data.branding.logoUrl}" style="height:48px; margin-bottom:12px;" />` : ''}
    <div style="font-weight:700; font-size:14px;">${data.supplier.name}</div>
  </div>
  <div style="text-align:right;">
    <div style="font-size:22px; font-weight:700; letter-spacing:1px; color:#111; margin-bottom:12px;">CAMPAIGN REPORT</div>
    <div style="font-weight:600; margin-bottom:4px;">${data.campaign.subject}</div>
    <div style="color:#555;">Sent: ${data.campaign.sentAt}</div>
  </div>
</div>

<hr style="border:none; border-top:1px solid #eee; margin-bottom:28px;" />

<div style="display:flex; gap:12px; margin-bottom:16px;">
  ${statCard('Sent', String(data.stats.sent))}
  ${statCard('Opens', String(data.stats.opens), `${data.stats.openRate}% open rate`)}
  ${statCard('Clicks', String(data.stats.clicks), `${data.stats.clickRate}% click rate`)}
</div>
<div style="display:flex; gap:12px; margin-bottom:32px;">
  ${statCard('Unsubscribed', String(data.stats.unsubscribed), `${data.stats.unsubscribeRate}%`)}
  ${statCard('Bounced', String(data.stats.bounced), `${data.stats.bounceRate}%`)}
  ${statCard('Complaints', String(data.stats.complained))}
</div>

${data.topLinks.length > 0
            ? `
<div style="margin-bottom:32px;">
  <div style="font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px; margin-bottom:8px;">Top Clicked Links</div>
  <table style="width:100%; border-collapse:collapse;">
    <thead>
      <tr style="border-bottom:2px solid #eee;">
        <th style="text-align:left; padding:8px 12px; font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px;">Link</th>
        <th style="text-align:right; padding:8px 12px; font-size:10px; text-transform:uppercase; color:#999; letter-spacing:0.5px;">Clicks</th>
      </tr>
    </thead>
    <tbody>
      ${data.topLinks
                .map((l) => `
      <tr style="border-bottom:1px solid #f5f5f5;">
        <td style="padding:10px 12px; color:#333; word-break:break-all;">${l.url}</td>
        <td style="padding:10px 12px; text-align:right; font-weight:600; color:#222;">${l.count}</td>
      </tr>`)
                .join('')}
    </tbody>
  </table>
</div>`
            : ''}

</div>
    `.trim();
    }
    async getBranding(companyId, storeId) {
        if (!storeId) {
            const [b] = await this.db
                .select()
                .from(schema_1.invoiceBranding)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoiceBranding.companyId, companyId), (0, drizzle_orm_1.isNull)(schema_1.invoiceBranding.storeId)))
                .execute();
            return b ?? null;
        }
        const rows = await this.db
            .select()
            .from(schema_1.invoiceBranding)
            .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoiceBranding.companyId, companyId), (0, drizzle_orm_1.or)((0, drizzle_orm_1.eq)(schema_1.invoiceBranding.storeId, storeId), (0, drizzle_orm_1.isNull)(schema_1.invoiceBranding.storeId))))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.invoiceBranding.storeId))
            .execute();
        return rows[0] ?? null;
    }
    normalizeBranding(branding) {
        return {
            ...branding,
            logoUrl: branding?.logoUrl?.trim()
                ? branding.logoUrl
                : this.DEFAULT_LOGO_URL,
        };
    }
    async htmlToPdf(html) {
        const browser = await playwright_chromium_1.chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.setContent(html, { waitUntil: 'networkidle' });
        await page.evaluate(async () => {
            const imgs = Array.from(document.images);
            await Promise.all(imgs.map((img) => img.complete
                ? Promise.resolve(true)
                : new Promise((res) => {
                    img.addEventListener('load', () => res(true));
                    img.addEventListener('error', () => res(true));
                })));
        });
        const pdfBuffer = await page.pdf({
            format: 'A4',
            margin: { top: '14mm', bottom: '20mm', left: '12mm', right: '12mm' },
            printBackground: true,
        });
        await browser.close();
        return pdfBuffer;
    }
};
exports.CampaignReportPdfService = CampaignReportPdfService;
exports.CampaignReportPdfService = CampaignReportPdfService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, aws_service_1.AwsService])
], CampaignReportPdfService);
//# sourceMappingURL=campaign-report-pdf.service.js.map