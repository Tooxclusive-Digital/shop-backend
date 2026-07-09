// src/domains/campaigns/services/campaign-report-csv.service.ts
import { Injectable, BadRequestException, Inject } from '@nestjs/common';
import { and, eq, asc } from 'drizzle-orm';
import { DRIZZLE } from 'src/infrastructure/drizzle/drizzle.module';
import { db } from 'src/infrastructure/drizzle/types/drizzle';
import { campaigns, campaignEvents } from 'src/infrastructure/drizzle/schema';

@Injectable()
export class CampaignReportCsvService {
  constructor(@Inject(DRIZZLE) private readonly db: db) {}

  async generateCsv(params: { companyId: string; campaignId: string }) {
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

    const events = await this.db
      .select({
        recipientEmail: campaignEvents.recipientEmail,
        eventType: campaignEvents.eventType,
        clickedUrl: campaignEvents.clickedUrl,
        createdAt: campaignEvents.createdAt,
      })
      .from(campaignEvents)
      .where(eq(campaignEvents.campaignId, campaignId))
      .orderBy(asc(campaignEvents.createdAt))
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
}

function csvEscape(value: string): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
