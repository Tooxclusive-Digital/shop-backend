import { db } from "../../../infrastructure/drizzle/types/drizzle";
export declare class CampaignReportCsvService {
    private readonly db;
    constructor(db: db);
    generateCsv(params: {
        companyId: string;
        campaignId: string;
    }): Promise<{
        csv: string;
        fileName: string;
    }>;
}
