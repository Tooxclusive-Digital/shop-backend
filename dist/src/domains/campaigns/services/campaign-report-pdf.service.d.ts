import { db } from "../../../infrastructure/drizzle/types/drizzle";
import { AwsService } from "../../../infrastructure/aws/aws.service";
export declare class CampaignReportPdfService {
    private readonly db;
    private readonly awsService;
    private readonly DEFAULT_LOGO_URL;
    constructor(db: db, awsService: AwsService);
    generateAndUploadReport(params: {
        companyId: string;
        campaignId: string;
    }): Promise<{
        pdfUrl: string;
        fileName: string;
    }>;
    private countEvents;
    private topClickedLinks;
    private renderReportTemplate;
    private getBranding;
    private normalizeBranding;
    private htmlToPdf;
}
