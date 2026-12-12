// src/domains/campaigns/services/campaign-report-pdf.service.ts
import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { and, eq, isNull, or, desc, sql } from 'drizzle-orm';
import { chromium } from 'playwright-chromium';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { AwsService } from 'src/infrastructure/aws/aws.service';
import {
  campaigns,
  campaignEvents,
  invoiceBranding,
} from 'src/infrastructure/drizzle/schema';
import { wrapInHtml } from 'src/infrastructure/utils/renderOfferLetter';

@Injectable()
export class CampaignReportPdfService {
  private readonly DEFAULT_LOGO_URL =
    'https://your-public-cdn.com/assets/invoice-default-logo.png';

  constructor(
    @Inject(DRIZZLE) private readonly db: db,
    private readonly awsService: AwsService,
  ) {}

  async generateAndUploadReport(params: {
    companyId: string;
    campaignId: string;
  }) {
    const { companyId, campaignId } = params;

    const [campaign] = await this.db
      .select()
      .from(campaigns)
      .where(
        and(eq(campaigns.id, campaignId), eq(campaigns.companyId, companyId)),
      )
      .execute();

    if (!campaign) throw new BadRequestException('Campaign not found');
    if (campaign.status !== 'sent') {
      throw new BadRequestException(
        'Report is only available once a campaign has been sent',
      );
    }

    // Opened and clicked count people, not events: one person opening
    // three times is one open.
    const [opened, clicked, bounced, complained, topLinks] = await Promise.all([
      this.countEvents(campaignId, 'opened'),
      this.countEvents(campaignId, 'clicked'),
      this.countEvents(campaignId, 'bounced'),
      this.countEvents(campaignId, 'complained'),
      this.topClickedLinks(campaignId),
    ]);

    const branding = await this.getBranding(
      campaign.companyId,
      campaign.storeId,
    );
    const normalizedBranding = this.normalizeBranding(branding);

    const sent = campaign.sentCount ?? 0;
    const pct = (n: number) =>
      sent > 0 ? Math.round((n / sent) * 1000) / 10 : 0;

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
        opens: opened,
        openRate: pct(opened),
        clicks: clicked,
        clickRate: pct(clicked),
        unsubscribed: campaign.unsubscribeCount ?? 0,
        unsubscribeRate: pct(campaign.unsubscribeCount ?? 0),
        bounced,
        bounceRate: pct(bounced),
        complained,
      },
      topLinks,
    };

    const html = wrapInHtml(this.renderReportTemplate(data));
    const pdfBuffer = await this.htmlToPdf(html);

    const safeSubject = campaign.subject.replace(/[^\w-]+/g, '-').slice(0, 60);
    const key = `company-${companyId}/campaigns/${campaignId}/report__${safeSubject}.pdf`;

    const uploaded = await this.awsService.uploadPublicPdf({ key, pdfBuffer });

    return {
      pdfUrl: uploaded.url,
      fileName: `campaign-report__${safeSubject}.pdf`,
    };
  }

  private async countEvents(campaignId: string, eventType: string) {
    const [row] = await this.db
      .select({
        count: sql<number>`count(distinct ${campaignEvents.recipientEmail})`,
      })
      .from(campaignEvents)
      .where(
        and(
          eq(campaignEvents.campaignId, campaignId),
          eq(campaignEvents.eventType, eventType as any),
        ),
      )
      .execute();
    return Number(row?.count ?? 0);
  }

  private async topClickedLinks(campaignId: string) {
    const rows = await this.db
      .select({
        url: campaignEvents.clickedUrl,
        count: sql<number>`count(*)`,
      })
      .from(campaignEvents)
      .where(
        and(
          eq(campaignEvents.campaignId, campaignId),
          eq(campaignEvents.eventType, 'clicked'),
        ),
      )
      .groupBy(campaignEvents.clickedUrl)
      .orderBy(desc(sql`count(*)`))
      .limit(10)
      .execute();

    return rows
      .filter((r) => !!r.url)
      .map((r) => ({ url: r.url as string, count: Number(r.count) }));
  }

  private renderReportTemplate(data: any): string {
    const statCard = (label: string, value: string, sub?: string) => `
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
  ${statCard('Opened', String(data.stats.opens), `${data.stats.openRate}% open rate`)}
  ${statCard('Clicked', String(data.stats.clicks), `${data.stats.clickRate}% click rate`)}
</div>
<div style="display:flex; gap:12px; margin-bottom:32px;">
  ${statCard('Unsubscribed', String(data.stats.unsubscribed), `${data.stats.unsubscribeRate}%`)}
  ${statCard('Bounced', String(data.stats.bounced), `${data.stats.bounceRate}%`)}
  ${statCard('Complaints', String(data.stats.complained))}
</div>

${
  data.topLinks.length > 0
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
        .map(
          (l: any) => `
      <tr style="border-bottom:1px solid #f5f5f5;">
        <td style="padding:10px 12px; color:#333; word-break:break-all;">${l.url}</td>
        <td style="padding:10px 12px; text-align:right; font-weight:600; color:#222;">${l.count}</td>
      </tr>`,
        )
        .join('')}
    </tbody>
  </table>
</div>`
    : ''
}

</div>
    `.trim();
  }

  private async getBranding(companyId: string, storeId?: string | null) {
    if (!storeId) {
      const [b] = await this.db
        .select()
        .from(invoiceBranding)
        .where(
          and(
            eq(invoiceBranding.companyId, companyId),
            isNull(invoiceBranding.storeId),
          ),
        )
        .execute();
      return b ?? null;
    }

    const rows = await this.db
      .select()
      .from(invoiceBranding)
      .where(
        and(
          eq(invoiceBranding.companyId, companyId),
          or(
            eq(invoiceBranding.storeId, storeId),
            isNull(invoiceBranding.storeId),
          ),
        ),
      )
      .orderBy(desc(invoiceBranding.storeId))
      .execute();

    return rows[0] ?? null;
  }

  private normalizeBranding(branding: any) {
    return {
      ...branding,
      logoUrl: branding?.logoUrl?.trim()
        ? branding.logoUrl
        : this.DEFAULT_LOGO_URL,
    };
  }

  private async htmlToPdf(html: string): Promise<Buffer> {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    // Closed even when the PDF fails: a browser left open holds its memory
    // until the server restarts.
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'networkidle' });

      await page.evaluate(async () => {
        const imgs = Array.from(document.images);
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve(true)
              : new Promise((res) => {
                  img.addEventListener('load', () => res(true));
                  img.addEventListener('error', () => res(true));
                }),
          ),
        );
      });

      const pdfBuffer = await page.pdf({
        format: 'A4',
        margin: { top: '14mm', bottom: '20mm', left: '12mm', right: '12mm' },
        printBackground: true,
      });

      return pdfBuffer;
    } finally {
      await browser.close();
    }
  }
}
