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
exports.InventoryReportService = void 0;
const common_1 = require("@nestjs/common");
const drizzle_orm_1 = require("drizzle-orm");
const playwright_chromium_1 = require("playwright-chromium");
const drizzle_module_1 = require("../../../../infrastructure/drizzle/drizzle.module");
const schema_1 = require("../../../../infrastructure/drizzle/schema");
const aws_service_1 = require("../../../../infrastructure/aws/aws.service");
const export_util_1 = require("../../../../infrastructure/exports/export.util");
const Handlebars = require("handlebars");
function parseDate(s, label) {
    if (!s)
        return undefined;
    const d = new Date(s);
    if (Number.isNaN(d.getTime()))
        throw new common_1.BadRequestException(`Invalid ${label} date`);
    return d;
}
function fmtDate(d) {
    if (!d)
        return '';
    return new Date(d).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}
function today() {
    return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}
const REPORT_TEMPLATE = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Helvetica Neue', Helvetica, sans-serif; font-size: 12px; color: #333; padding: 32px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 28px; border-bottom: 2px solid {{primaryColor}}; padding-bottom: 16px; }
    .brand { display: flex; flex-direction: column; gap: 4px; }
    .brand img { height: 48px; object-fit: contain; }
    .brand-name { font-size: 18px; font-weight: 700; color: {{primaryColor}}; }
    .brand-sub { font-size: 11px; color: #777; }
    .report-meta { text-align: right; }
    .report-title { font-size: 20px; font-weight: 700; color: #222; }
    .report-sub { font-size: 11px; color: #777; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    thead tr { background: {{primaryColor}}; }
    thead th { padding: 8px 10px; text-align: left; font-size: 11px; font-weight: 600; color: #fff; white-space: nowrap; }
    tbody tr:nth-child(even) { background: #f9f9f9; }
    tbody td { padding: 7px 10px; font-size: 11px; border-bottom: 1px solid #eee; word-break: break-word; }
    .footer { margin-top: 24px; font-size: 10px; color: #aaa; text-align: center; }
    .section-header { margin: 20px 0 6px; font-size: 12px; font-weight: 700; color: #444; border-left: 3px solid {{primaryColor}}; padding-left: 8px; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      {{#if logoUrl}}
        <img src="{{logoUrl}}" />
      {{else}}
        <div class="brand-name">{{companyName}}</div>
      {{/if}}
      <div class="brand-sub">{{companyName}}</div>
    </div>
    <div class="report-meta">
      <div class="report-title">{{reportTitle}}</div>
      {{#if dateRange}}<div class="report-sub">Period: {{dateRange}}</div>{{/if}}
      <div class="report-sub">Generated: {{generatedAt}}</div>
      {{#if totalRows}}<div class="report-sub">{{totalRows}} record(s)</div>{{/if}}
    </div>
  </div>

  {{#if sections}}
    {{#each sections}}
      <div class="section-header">{{this.heading}}</div>
      <table>
        <thead><tr>{{#each ../columns}}<th>{{this}}</th>{{/each}}</tr></thead>
        <tbody>
          {{#each this.rows}}
            <tr>{{#each this}}<td>{{this}}</td>{{/each}}</tr>
          {{/each}}
        </tbody>
      </table>
    {{/each}}
  {{else}}
    <table>
      <thead><tr>{{#each columns}}<th>{{this}}</th>{{/each}}</tr></thead>
      <tbody>
        {{#each rows}}
          <tr>{{#each this}}<td>{{this}}</td>{{/each}}</tr>
        {{/each}}
      </tbody>
    </table>
  {{/if}}

  <div class="footer">{{companyName}} · {{reportTitle}} · {{generatedAt}}</div>
</body>
</html>
`;
const compiledTemplate = Handlebars.compile(REPORT_TEMPLATE);
let InventoryReportService = class InventoryReportService {
    constructor(db, aws) {
        this.db = db;
        this.aws = aws;
    }
    async getBranding(companyId) {
        const [[b], [co]] = await Promise.all([
            this.db
                .select({
                supplierName: schema_1.invoiceBranding.supplierName,
                logoUrl: schema_1.invoiceBranding.logoUrl,
                primaryColor: schema_1.invoiceBranding.primaryColor,
            })
                .from(schema_1.invoiceBranding)
                .where((0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.invoiceBranding.companyId, companyId), (0, drizzle_orm_1.isNull)(schema_1.invoiceBranding.storeId)))
                .limit(1)
                .execute(),
            this.db
                .select({ name: schema_1.companies.name })
                .from(schema_1.companies)
                .where((0, drizzle_orm_1.eq)(schema_1.companies.id, companyId))
                .limit(1)
                .execute(),
        ]);
        return {
            supplierName: b?.supplierName || co?.name || null,
            logoUrl: b?.logoUrl ?? null,
            primaryColor: b?.primaryColor ?? '#1a56db',
        };
    }
    async renderPdf(companyId, opts) {
        const branding = await this.getBranding(companyId);
        const primaryColor = branding.primaryColor;
        const logoUrl = branding.logoUrl;
        const companyName = branding.supplierName ?? '';
        const totalRows = opts.sections
            ? opts.sections.reduce((s, sec) => s + sec.rows.length, 0)
            : (opts.rows?.length ?? 0);
        const html = compiledTemplate({
            primaryColor,
            logoUrl,
            companyName,
            reportTitle: opts.reportTitle,
            dateRange: opts.dateRange ?? null,
            generatedAt: fmtDate(new Date()),
            totalRows,
            columns: opts.columns,
            rows: opts.rows ?? null,
            sections: opts.sections ?? null,
        });
        const browser = await playwright_chromium_1.chromium.launch({
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });
        try {
            const page = await (await browser.newContext()).newPage();
            await page.setContent(html, { waitUntil: 'networkidle' });
            return (await page.pdf({
                format: 'A4',
                margin: { top: '10mm', bottom: '14mm', left: '10mm', right: '10mm' },
            }));
        }
        finally {
            await browser.close();
        }
    }
    async uploadCsvExcel(rows, columns, filename, companyId, format) {
        if (!rows.length)
            throw new common_1.BadRequestException('No data available for this report');
        const filePath = format === 'excel'
            ? await export_util_1.ExportUtil.exportToExcel(rows, columns, filename)
            : export_util_1.ExportUtil.exportToCSV(rows, columns, filename);
        return this.aws.uploadFilePath(filePath, companyId, 'report', 'inventory');
    }
    async uploadPdf(buffer, filename, companyId) {
        return this.aws.uploadPublicPdf({
            key: `company-${companyId}/reports/${filename}.pdf`,
            pdfBuffer: buffer,
        });
    }
    name(base, ...parts) {
        const clean = parts.filter(Boolean).map((p) => String(p)
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9\-]/g, ''));
        return [base, ...clean, today()].join('_');
    }
    async exportStockSnapshot(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const where = [(0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId)];
        if (opts?.locationId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.locationId, opts.locationId));
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.storeId, opts.storeId));
        const raw = await this.db
            .select({
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            location: schema_1.inventoryLocations.name,
            locationType: schema_1.inventoryLocations.type,
            available: schema_1.inventoryItems.available,
            reserved: schema_1.inventoryItems.reserved,
            safetyStock: schema_1.inventoryItems.safetyStock,
            status: schema_1.products.status,
        })
            .from(schema_1.inventoryItems)
            .innerJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryLocations.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryItems.locationId)))
            .innerJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryItems.productVariantId)))
            .innerJoin(schema_1.products, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId)))
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy(schema_1.products.name, schema_1.productVariants.title, schema_1.inventoryLocations.name)
            .execute();
        if (!raw.length)
            throw new common_1.BadRequestException('No stock data available');
        const cols = [
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'location_type', title: 'Type' },
            { field: 'on_hand', title: 'On Hand' },
            { field: 'reserved', title: 'Reserved' },
            { field: 'available', title: 'Available' },
            { field: 'safety_stock', title: 'Safety Stock' },
            { field: 'status', title: 'Product Status' },
        ];
        const rows = raw.map((r) => {
            const available = Number(r.available ?? 0);
            const reserved = Number(r.reserved ?? 0);
            const safetyStock = Number(r.safetyStock ?? 0);
            const sellable = Math.max(0, available - reserved - safetyStock);
            return {
                product: r.product,
                variant: r.variant ?? '',
                sku: r.sku ?? '',
                location: r.location,
                location_type: r.locationType ?? '',
                on_hand: String(available),
                reserved: String(reserved),
                available: String(sellable),
                safety_stock: String(safetyStock),
                status: r.status ?? '',
            };
        });
        const filename = this.name('stock-snapshot');
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Stock Snapshot',
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
    async exportLowStock(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const where = [
            (0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId),
            (0, drizzle_orm_1.sql) `${schema_1.inventoryItems.available} <= ${schema_1.inventoryItems.safetyStock}`,
        ];
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.storeId, opts.storeId));
        const raw = await this.db
            .select({
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            location: schema_1.inventoryLocations.name,
            available: schema_1.inventoryItems.available,
            safetyStock: schema_1.inventoryItems.safetyStock,
        })
            .from(schema_1.inventoryItems)
            .innerJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryLocations.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryItems.locationId)))
            .innerJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryItems.productVariantId)))
            .innerJoin(schema_1.products, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId)))
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy(schema_1.inventoryItems.available, schema_1.products.name)
            .execute();
        if (!raw.length)
            throw new common_1.BadRequestException('No low-stock items found');
        const cols = [
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'available', title: 'Available' },
            { field: 'safety_stock', title: 'Safety Stock' },
            { field: 'deficit', title: 'Deficit' },
            { field: 'flag', title: 'Status' },
        ];
        const rows = raw.map((r) => {
            const avail = Number(r.available ?? 0);
            const safety = Number(r.safetyStock ?? 0);
            return {
                product: r.product,
                variant: r.variant ?? '',
                sku: r.sku ?? '',
                location: r.location,
                available: String(avail),
                safety_stock: String(safety),
                deficit: String(Math.max(0, safety - avail)),
                flag: avail <= 0 ? 'Out of Stock' : 'Low Stock',
            };
        });
        const filename = this.name('low-stock');
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Low Stock / Out of Stock',
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
    async exportMovements(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const fromDate = parseDate(opts?.from, 'from');
        const toDate = parseDate(opts?.to, 'to');
        const where = [(0, drizzle_orm_1.eq)(schema_1.inventoryMovements.companyId, companyId)];
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryMovements.storeId, opts.storeId));
        if (opts?.locationId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryMovements.locationId, opts.locationId));
        if (fromDate)
            where.push((0, drizzle_orm_1.gte)(schema_1.inventoryMovements.createdAt, fromDate));
        if (toDate)
            where.push((0, drizzle_orm_1.lte)(schema_1.inventoryMovements.createdAt, toDate));
        if (opts?.types?.length) {
            where.push((0, drizzle_orm_1.inArray)(schema_1.inventoryMovements.type, opts.types));
        }
        const raw = await this.db
            .select({
            createdAt: schema_1.inventoryMovements.createdAt,
            type: schema_1.inventoryMovements.type,
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            location: schema_1.inventoryLocations.name,
            deltaAvailable: schema_1.inventoryMovements.deltaAvailable,
            deltaReserved: schema_1.inventoryMovements.deltaReserved,
            refType: schema_1.inventoryMovements.refType,
            note: schema_1.inventoryMovements.note,
        })
            .from(schema_1.inventoryMovements)
            .leftJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryLocations.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryMovements.locationId)))
            .leftJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryMovements.productVariantId)))
            .leftJoin(schema_1.products, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId)))
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.inventoryMovements.createdAt))
            .execute();
        if (!raw.length)
            throw new common_1.BadRequestException('No movements found for this period');
        const cols = [
            { field: 'date', title: 'Date' },
            { field: 'type', title: 'Movement Type' },
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'stock_in', title: 'Stock In' },
            { field: 'stock_out', title: 'Stock Out' },
            { field: 'reference', title: 'Reference' },
            { field: 'note', title: 'Note' },
        ];
        const rows = raw.map((r) => {
            const delta = Number(r.deltaAvailable ?? 0);
            return {
                date: fmtDate(r.createdAt),
                type: r.type ?? '',
                product: r.product ?? '',
                variant: r.variant ?? '',
                sku: r.sku ?? '',
                location: r.location ?? '',
                stock_in: delta > 0 ? String(delta) : '',
                stock_out: delta < 0 ? String(Math.abs(delta)) : '',
                reference: r.refType ?? '',
                note: r.note ?? '',
            };
        });
        const dateRange = opts?.from || opts?.to
            ? `${opts?.from ?? ''} → ${opts?.to ?? 'today'}`
            : undefined;
        const filename = this.name('stock-movements', opts?.from, opts?.to);
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Stock Movement Report',
                dateRange,
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
    async exportTransferSummary(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const fromDate = parseDate(opts?.from, 'from');
        const toDate = parseDate(opts?.to, 'to');
        const where = [(0, drizzle_orm_1.eq)(schema_1.inventoryTransfers.companyId, companyId)];
        if (fromDate)
            where.push((0, drizzle_orm_1.gte)(schema_1.inventoryTransfers.createdAt, fromDate));
        if (toDate)
            where.push((0, drizzle_orm_1.lte)(schema_1.inventoryTransfers.createdAt, toDate));
        if (opts?.status)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryTransfers.status, opts.status));
        const transfers = await this.db
            .select({
            id: schema_1.inventoryTransfers.id,
            reference: schema_1.inventoryTransfers.reference,
            status: schema_1.inventoryTransfers.status,
            notes: schema_1.inventoryTransfers.notes,
            createdAt: schema_1.inventoryTransfers.createdAt,
            completedAt: schema_1.inventoryTransfers.completedAt,
            fromLocation: { name: schema_1.inventoryLocations.name },
            toLocation: { name: (0, drizzle_orm_1.sql) `tl.name` },
        })
            .from(schema_1.inventoryTransfers)
            .innerJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryTransfers.fromLocationId))
            .innerJoin((0, drizzle_orm_1.sql) `inventory_locations tl`, (0, drizzle_orm_1.sql) `tl.id = ${schema_1.inventoryTransfers.toLocationId}`)
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.inventoryTransfers.createdAt))
            .execute();
        if (!transfers.length)
            throw new common_1.BadRequestException('No transfers found for this period');
        const transferIds = transfers.map((t) => t.id);
        const items = await this.db
            .select({
            transferId: schema_1.inventoryTransferItems.transferId,
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            quantity: schema_1.inventoryTransferItems.quantity,
        })
            .from(schema_1.inventoryTransferItems)
            .innerJoin(schema_1.productVariants, (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryTransferItems.productVariantId))
            .innerJoin(schema_1.products, (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId))
            .where((0, drizzle_orm_1.inArray)(schema_1.inventoryTransferItems.transferId, transferIds))
            .execute();
        const itemsByTransfer = new Map();
        for (const item of items) {
            const list = itemsByTransfer.get(item.transferId) ?? [];
            list.push(item);
            itemsByTransfer.set(item.transferId, list);
        }
        const cols = [
            { field: 'reference', title: 'Reference' },
            { field: 'from', title: 'From' },
            { field: 'to', title: 'To' },
            { field: 'status', title: 'Status' },
            { field: 'date', title: 'Date' },
            { field: 'completed', title: 'Completed' },
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'qty', title: 'Qty' },
        ];
        const flatRows = [];
        for (const t of transfers) {
            const tItems = itemsByTransfer.get(t.id) ?? [];
            if (!tItems.length) {
                flatRows.push({
                    reference: t.reference ?? t.id.slice(0, 8),
                    from: t.fromLocation?.name ?? '',
                    to: t.toLocation?.name ?? '',
                    status: t.status,
                    date: fmtDate(t.createdAt),
                    completed: fmtDate(t.completedAt),
                    product: '',
                    variant: '',
                    sku: '',
                    qty: '',
                });
            }
            else {
                for (const item of tItems) {
                    flatRows.push({
                        reference: t.reference ?? t.id.slice(0, 8),
                        from: t.fromLocation?.name ?? '',
                        to: t.toLocation?.name ?? '',
                        status: t.status,
                        date: fmtDate(t.createdAt),
                        completed: fmtDate(t.completedAt),
                        product: item.product,
                        variant: item.variant ?? '',
                        sku: item.sku ?? '',
                        qty: String(item.quantity),
                    });
                }
            }
        }
        const dateRange = opts?.from || opts?.to
            ? `${opts?.from ?? ''} → ${opts?.to ?? 'today'}`
            : undefined;
        const filename = this.name('transfer-summary', opts?.from, opts?.to);
        if (format === 'pdf') {
            const sections = transfers.map((t) => ({
                heading: `${t.reference ?? t.id.slice(0, 8)} · ${t.fromLocation?.name} → ${t.toLocation?.name} · ${t.status.toUpperCase()} · ${fmtDate(t.createdAt)}`,
                rows: (itemsByTransfer.get(t.id) ?? []).map((item) => [
                    item.product,
                    item.variant ?? '',
                    item.sku ?? '',
                    String(item.quantity),
                ]),
            }));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Transfer Summary',
                dateRange,
                columns: ['Product', 'Variant', 'SKU', 'Qty'],
                sections,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(flatRows, cols, filename, companyId, format);
    }
    async exportValuation(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const where = [(0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId)];
        if (opts?.locationId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.locationId, opts.locationId));
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.storeId, opts.storeId));
        const raw = await this.db
            .select({
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            location: schema_1.inventoryLocations.name,
            available: schema_1.inventoryItems.available,
            reserved: schema_1.inventoryItems.reserved,
            unitPrice: schema_1.productVariants.regularPrice,
        })
            .from(schema_1.inventoryItems)
            .innerJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryLocations.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryItems.locationId)))
            .innerJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryItems.productVariantId)))
            .innerJoin(schema_1.products, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId)))
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy(schema_1.products.name, schema_1.productVariants.title)
            .execute();
        if (!raw.length)
            throw new common_1.BadRequestException('No inventory data available');
        const cols = [
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'on_hand', title: 'On Hand' },
            { field: 'unit_price', title: 'Unit Price' },
            { field: 'total_value', title: 'Total Value' },
        ];
        const rows = raw.map((r) => {
            const onHand = Number(r.available ?? 0);
            const price = Number(r.unitPrice ?? 0);
            return {
                product: r.product,
                variant: r.variant ?? '',
                sku: r.sku ?? '',
                location: r.location,
                on_hand: String(onHand),
                unit_price: price.toLocaleString('en-NG', {
                    style: 'currency',
                    currency: 'NGN',
                }),
                total_value: (onHand * price).toLocaleString('en-NG', {
                    style: 'currency',
                    currency: 'NGN',
                }),
            };
        });
        const filename = this.name('inventory-valuation');
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Inventory Valuation',
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
    async exportDispatchSummary(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const fromDate = parseDate(opts?.from, 'from');
        const toDate = parseDate(opts?.to, 'to');
        const where = [(0, drizzle_orm_1.eq)(schema_1.orderDispatches.companyId, companyId)];
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.orderDispatches.storeId, opts.storeId));
        if (fromDate)
            where.push((0, drizzle_orm_1.gte)(schema_1.orderDispatches.createdAt, fromDate));
        if (toDate)
            where.push((0, drizzle_orm_1.lte)(schema_1.orderDispatches.createdAt, toDate));
        const dispatches = await this.db
            .select({
            id: schema_1.orderDispatches.id,
            orderId: schema_1.orderDispatches.orderId,
            status: schema_1.orderDispatches.status,
            dispatchedAt: schema_1.orderDispatches.dispatchedAt,
            createdAt: schema_1.orderDispatches.createdAt,
            orderNumber: schema_1.orders.orderNumber,
        })
            .from(schema_1.orderDispatches)
            .leftJoin(schema_1.orders, (0, drizzle_orm_1.eq)(schema_1.orders.id, schema_1.orderDispatches.orderId))
            .where((0, drizzle_orm_1.and)(...where))
            .orderBy((0, drizzle_orm_1.desc)(schema_1.orderDispatches.createdAt))
            .execute();
        if (!dispatches.length)
            throw new common_1.BadRequestException('No dispatches found for this period');
        const orderIds = [...new Set(dispatches.map((d) => d.orderId))];
        const allItems = await this.db
            .select({
            orderId: schema_1.orderItems.orderId,
            name: schema_1.orderItems.name,
            sku: schema_1.orderItems.sku,
            quantity: schema_1.orderItems.quantity,
        })
            .from(schema_1.orderItems)
            .where((0, drizzle_orm_1.inArray)(schema_1.orderItems.orderId, orderIds))
            .execute();
        const itemsByOrder = new Map();
        for (const item of allItems) {
            const list = itemsByOrder.get(item.orderId) ?? [];
            list.push(item);
            itemsByOrder.set(item.orderId, list);
        }
        const cols = [
            { field: 'date', title: 'Date' },
            { field: 'order', title: 'Order' },
            { field: 'status', title: 'Status' },
            { field: 'dispatched_at', title: 'Dispatched At' },
            { field: 'product', title: 'Product' },
            { field: 'sku', title: 'SKU' },
            { field: 'qty', title: 'Qty' },
        ];
        const flatRows = [];
        for (const d of dispatches) {
            const dItems = itemsByOrder.get(d.orderId) ?? [];
            if (!dItems.length) {
                flatRows.push({
                    date: fmtDate(d.createdAt),
                    order: d.orderNumber ?? d.orderId.slice(0, 8),
                    status: d.status,
                    dispatched_at: fmtDate(d.dispatchedAt),
                    product: '',
                    sku: '',
                    qty: '',
                });
            }
            else {
                for (const item of dItems) {
                    flatRows.push({
                        date: fmtDate(d.createdAt),
                        order: d.orderNumber ?? d.orderId.slice(0, 8),
                        status: d.status,
                        dispatched_at: fmtDate(d.dispatchedAt),
                        product: item.name,
                        sku: item.sku ?? '',
                        qty: String(item.quantity),
                    });
                }
            }
        }
        const dateRange = opts?.from || opts?.to
            ? `${opts?.from ?? ''} → ${opts?.to ?? 'today'}`
            : undefined;
        const filename = this.name('dispatch-summary', opts?.from, opts?.to);
        if (format === 'pdf') {
            const sections = dispatches.map((d) => ({
                heading: `Order ${d.orderNumber ?? d.orderId.slice(0, 8)} · ${d.status.toUpperCase()} · ${fmtDate(d.createdAt)}`,
                rows: (itemsByOrder.get(d.orderId) ?? []).map((item) => [
                    item.name,
                    item.sku ?? '',
                    String(item.quantity),
                ]),
            }));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Dispatch Summary',
                dateRange,
                columns: ['Product', 'SKU', 'Qty'],
                sections,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(flatRows, cols, filename, companyId, format);
    }
    async exportDeadStock(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const days = opts?.days ?? 30;
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - days);
        const where = [(0, drizzle_orm_1.eq)(schema_1.inventoryItems.companyId, companyId)];
        if (opts?.storeId)
            where.push((0, drizzle_orm_1.eq)(schema_1.inventoryItems.storeId, opts.storeId));
        const stockRows = await this.db
            .select({
            variantId: schema_1.inventoryItems.productVariantId,
            locationId: schema_1.inventoryItems.locationId,
            product: schema_1.products.name,
            variant: schema_1.productVariants.title,
            sku: schema_1.productVariants.sku,
            location: schema_1.inventoryLocations.name,
            available: schema_1.inventoryItems.available,
            reserved: schema_1.inventoryItems.reserved,
        })
            .from(schema_1.inventoryItems)
            .innerJoin(schema_1.inventoryLocations, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.inventoryLocations.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.inventoryLocations.id, schema_1.inventoryItems.locationId)))
            .innerJoin(schema_1.productVariants, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.productVariants.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.productVariants.id, schema_1.inventoryItems.productVariantId)))
            .innerJoin(schema_1.products, (0, drizzle_orm_1.and)((0, drizzle_orm_1.eq)(schema_1.products.companyId, companyId), (0, drizzle_orm_1.eq)(schema_1.products.id, schema_1.productVariants.productId)))
            .where((0, drizzle_orm_1.and)(...where, (0, drizzle_orm_1.sql) `${schema_1.inventoryItems.available} > 0`))
            .execute();
        if (!stockRows.length)
            throw new common_1.BadRequestException('No inventory data available');
        const lastMovements = await this.db
            .select({
            variantId: schema_1.inventoryMovements.productVariantId,
            locationId: schema_1.inventoryMovements.locationId,
            lastMovement: (0, drizzle_orm_1.sql) `MAX(${schema_1.inventoryMovements.createdAt})`,
        })
            .from(schema_1.inventoryMovements)
            .where((0, drizzle_orm_1.eq)(schema_1.inventoryMovements.companyId, companyId))
            .groupBy(schema_1.inventoryMovements.productVariantId, schema_1.inventoryMovements.locationId)
            .execute();
        const movementMap = new Map();
        for (const m of lastMovements) {
            movementMap.set(`${m.variantId}:${m.locationId}`, m.lastMovement);
        }
        const deadRows = stockRows
            .map((r) => {
            const lastMoved = movementMap.get(`${r.variantId}:${r.locationId}`) ?? null;
            const daysInactive = lastMoved
                ? Math.floor((Date.now() - new Date(lastMoved).getTime()) / 86_400_000)
                : 999;
            return { ...r, lastMoved, daysInactive };
        })
            .filter((r) => r.daysInactive >= days)
            .sort((a, b) => b.daysInactive - a.daysInactive);
        if (!deadRows.length)
            throw new common_1.BadRequestException(`No items with zero movement in the last ${days} days`);
        const cols = [
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'on_hand', title: 'On Hand' },
            { field: 'last_movement', title: 'Last Movement' },
            { field: 'days_inactive', title: 'Days Inactive' },
        ];
        const rows = deadRows.map((r) => ({
            product: r.product,
            variant: r.variant ?? '',
            sku: r.sku ?? '',
            location: r.location,
            on_hand: String(Number(r.available ?? 0)),
            last_movement: r.lastMoved ? fmtDate(r.lastMoved) : 'Never',
            days_inactive: r.daysInactive >= 999 ? 'Never moved' : String(r.daysInactive),
        }));
        const filename = this.name('dead-stock', `${days}d`);
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: `Dead Stock Report (${days} days)`,
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
    async exportStockPeriod(companyId, opts) {
        const format = opts?.format ?? 'csv';
        const fromDate = parseDate(opts?.from, 'from');
        const toDate = parseDate(opts?.to, 'to');
        if (!fromDate || !toDate) {
            throw new common_1.BadRequestException('Both from and to dates are required for the stock period report');
        }
        const raw = await this.db.execute((0, drizzle_orm_1.sql) `
      SELECT
        p.name                                               AS product,
        pv.title                                             AS variant,
        pv.sku,
        il.name                                              AS location,
        ii.available                                         AS current_stock,
        COALESCE(SUM(CASE WHEN im.created_at > ${toDate}   THEN im.delta_available ELSE 0 END), 0) AS after_period_net,
        COALESCE(SUM(CASE WHEN im.created_at >= ${fromDate} AND im.created_at <= ${toDate} AND im.delta_available > 0
                     THEN im.delta_available ELSE 0 END), 0)                                        AS received,
        ABS(COALESCE(SUM(CASE WHEN im.created_at >= ${fromDate} AND im.created_at <= ${toDate} AND im.delta_available < 0
                          THEN im.delta_available ELSE 0 END), 0))                                  AS dispatched
      FROM inventory_items ii
      JOIN product_variants pv ON pv.id = ii.product_variant_id AND pv.company_id = ${companyId}
      JOIN products         p  ON p.id  = pv.product_id
      JOIN inventory_locations il ON il.id = ii.location_id
      LEFT JOIN inventory_movements im
             ON im.product_variant_id = ii.product_variant_id
            AND im.location_id        = ii.location_id
            AND im.company_id         = ${companyId}
      WHERE ii.company_id = ${companyId}
      GROUP BY p.name, pv.title, pv.sku, il.name, ii.available
      ORDER BY p.name, pv.title, il.name
    `);
        if (!raw.rows.length)
            throw new common_1.BadRequestException('No stock data found');
        const cols = [
            { field: 'product', title: 'Product' },
            { field: 'variant', title: 'Variant' },
            { field: 'sku', title: 'SKU' },
            { field: 'location', title: 'Location' },
            { field: 'opening', title: 'Opening Stock' },
            { field: 'received', title: 'Received' },
            { field: 'dispatched', title: 'Dispatched' },
            { field: 'closing', title: 'Closing Stock' },
        ];
        const rows = raw.rows.map((r) => {
            const afterNet = Number(r.after_period_net);
            const received = Number(r.received);
            const dispatched = Number(r.dispatched);
            const current = Number(r.current_stock);
            const closing = current - afterNet;
            const opening = closing - (received - dispatched);
            return {
                product: r.product,
                variant: r.variant ?? '',
                sku: r.sku ?? '',
                location: r.location,
                opening: String(Math.max(0, opening)),
                received: String(received),
                dispatched: String(dispatched),
                closing: String(Math.max(0, closing)),
            };
        });
        const dateRange = `${opts?.from ?? ''} → ${opts?.to ?? ''}`;
        const filename = this.name('stock-period', opts?.from, opts?.to);
        if (format === 'pdf') {
            const pdfRows = rows.map((r) => cols.map((c) => r[c.field] ?? ''));
            const buf = await this.renderPdf(companyId, {
                reportTitle: 'Stock Period Report',
                dateRange,
                columns: cols.map((c) => c.title),
                rows: pdfRows,
            });
            return this.uploadPdf(buf, filename, companyId);
        }
        return this.uploadCsvExcel(rows, cols, filename, companyId, format);
    }
};
exports.InventoryReportService = InventoryReportService;
exports.InventoryReportService = InventoryReportService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Inject)(drizzle_module_1.DRIZZLE)),
    __metadata("design:paramtypes", [Object, aws_service_1.AwsService])
], InventoryReportService);
//# sourceMappingURL=inventory-report.service.js.map