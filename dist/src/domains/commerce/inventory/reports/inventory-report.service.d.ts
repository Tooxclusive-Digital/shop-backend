import { db } from "../../../../infrastructure/drizzle/types/drizzle";
import { AwsService } from "../../../../infrastructure/aws/aws.service";
type Format = 'csv' | 'excel' | 'pdf';
export declare class InventoryReportService {
    private readonly db;
    private readonly aws;
    constructor(db: db, aws: AwsService);
    private getBranding;
    private renderPdf;
    private uploadCsvExcel;
    private uploadPdf;
    private name;
    exportStockSnapshot(companyId: string, opts?: {
        locationId?: string;
        storeId?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportLowStock(companyId: string, opts?: {
        storeId?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportMovements(companyId: string, opts?: {
        locationId?: string;
        storeId?: string;
        from?: string;
        to?: string;
        types?: string[];
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportTransferSummary(companyId: string, opts?: {
        from?: string;
        to?: string;
        status?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportValuation(companyId: string, opts?: {
        locationId?: string;
        storeId?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportDispatchSummary(companyId: string, opts?: {
        storeId?: string;
        from?: string;
        to?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportDeadStock(companyId: string, opts?: {
        days?: number;
        storeId?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
    exportStockPeriod(companyId: string, opts?: {
        from?: string;
        to?: string;
        format?: Format;
    }): Promise<{
        key: string;
        url: string;
    }>;
}
export {};
