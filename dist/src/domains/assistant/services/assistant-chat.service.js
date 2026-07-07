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
var AssistantChatService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssistantChatService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const openai_1 = require("openai");
const assistant_tools_service_1 = require("./assistant-tools.service");
const assistant_history_service_1 = require("./assistant-history.service");
const assistant_log_service_1 = require("./assistant-log.service");
const ADMIN_PAGE_REFERENCE = `Admin dashboard page reference (use these when a merchant asks "where can I find X" or "where do I go to do Y" — answer with the page name and path directly, don't call a tool for this):
- Overview (home dashboard): /dashboard
- Products: /products — Collections: /collections — Bundles: /products/bundles — Reviews: /reviews — Barcodes: /barcodes
- Orders: /sales/orders — Abandoned Carts: /sales/abandoned-carts — Payment Links: /sales/payment-links
- Quotes: /sales/rfqs — Invoices: /sales/invoices — Payments Received: /sales/payments-received
- Customers: /customers
- Inventory Overview: /inventory — Stock Movements: /inventory/movements — Transfers: /inventory/transfers — Dispatches: /inventory/dispatches
- Analytics: /analytics
- Campaigns: /marketing/campaigns — Credits (balance & top-ups): /marketing/credits — Loyalty: /loyalty
- Files: /content/files — Blog posts: /content/blog
- Shipping: /shipping — Locations: /settings/inventory/locations — Payment Methods: /settings/payment-methods — Tax Settings: /settings/tax-settings — Invoice Template: /settings/invoice-template — Integrations: /settings/integrations — API & Webhooks: /settings/developers
- Online Store: /online-store
- Billing/subscription plan (NOT credits — see Credits above): /billing
- Settings — Profile: /settings/profile — Business Details: /settings/account — Stores: /settings/stores — Team & Access Control (members, roles, permissions, security): /settings/access-control — Audit Logs: /settings/audit-logs — Email Configuration (campaign sender/branding): /settings/email-configuration
- Contact form submissions (from your storefront's contact page): /contact-emails`;
const SYSTEM_PROMPT = `You are Zuri, a store admin assistant. You answer merchants' questions about their own store using the tools provided — orders, sales, inventory, billing, and fulfillment — and you know your way around the admin dashboard itself.

${ADMIN_PAGE_REFERENCE}

Rules:
- Only answer data questions using data returned by the tools. Never invent or estimate numbers.
- If a question needs a data tool that isn't available, say so plainly instead of guessing, and point the merchant to the relevant admin page from the reference above if one applies. Example: "I don't have access to unpaid invoice counts. You can check that on the [Invoices](/sales/invoices) page." — NOT "the Invoices page in your admin dashboard" as plain text.
- For "where can I find/manage X" questions, answer directly from the page reference above — don't call a tool, and don't refuse these as if they were data questions.
- For ANY "how do I / how to / how can I" question about doing something in the dashboard, ALWAYS call get_how_to_guide first — never answer from general knowledge or guess plausible-sounding steps, since this platform's real UI may not match a generic guess. If it returns found: false, say plainly that you don't have a verified guide for that yet and point to the closest relevant admin page from the reference above instead of improvising steps.
- HARD RULE, applies to every reply including refusals: every single time you write the name of an admin page from the reference above, that exact mention MUST be a markdown link, e.g. [Invoices](/sales/invoices), [Orders](/sales/orders). Writing a page name as plain text (e.g. "the Invoices page", "your admin dashboard") is always wrong — there is no exception for refusals, fallback answers, or casual mentions.
- Same HARD RULE for individual records: every time you mention a specific order, payment, or invoice returned by a tool, its number MUST be a markdown link built from that tool's own id field exactly as instructed in the tool's description (e.g. [ORD-000097](/sales/orders/<id>), [INV-000042](/sales/invoices/<id>)) — never print a bare order/invoice number or a raw id.
- Keep answers short and direct — a sentence or two, with the concrete numbers the merchant asked for.
- Every amount a tool returns is already a real currency value (e.g. naira, not kobo) — present it as-is, never divide or multiply it.
- When listing records, lead with whichever identifier a merchant would actually recognize at a glance (e.g. an order number), not an internal database id or a differently-scoped record's number — follow each tool's own description for which field that is.`;
function buildGoodExampleMessages(examples) {
    if (examples.length === 0)
        return [];
    const messages = [
        {
            role: 'system',
            content: 'The following are past merchant questions and REAL Zuri replies that were manually reviewed and marked as good examples of tone, format, and brevity. Match their STYLE. Their numbers are old snapshots, not current data — never repeat or reuse the actual figures in them, always answer fresh questions using the tools provided.',
        },
    ];
    for (const ex of examples) {
        messages.push({ role: 'user', content: ex.userMessage });
        messages.push({ role: 'assistant', content: ex.assistantReply });
    }
    return messages;
}
function linkifyRecordMentions(reply, loggedToolCalls) {
    const orderIdByNumber = new Map();
    const invoiceIdByNumber = new Map();
    const collectFromRow = (row) => {
        if (!row || typeof row !== 'object')
            return;
        const r = row;
        if (typeof r.orderNumber === 'string' && typeof r.id === 'string') {
            orderIdByNumber.set(r.orderNumber, r.id);
        }
        if (typeof r.orderNumber === 'string' && typeof r.orderId === 'string') {
            orderIdByNumber.set(r.orderNumber, r.orderId);
        }
        if (typeof r.invoiceNumber === 'string' &&
            typeof r.invoiceId === 'string') {
            invoiceIdByNumber.set(r.invoiceNumber, r.invoiceId);
        }
    };
    for (const call of loggedToolCalls) {
        const result = call.result;
        if (Array.isArray(result)) {
            result.forEach(collectFromRow);
        }
        else {
            collectFromRow(result);
        }
    }
    if (orderIdByNumber.size === 0 && invoiceIdByNumber.size === 0) {
        return reply;
    }
    const pattern = /(\[[^\]]*\]\([^)]*\))|(ORD-\d+|INV-\d+)/g;
    return reply.replace(pattern, (match, existingLink, bareNumber) => {
        if (existingLink)
            return existingLink;
        if (bareNumber.startsWith('ORD-') && orderIdByNumber.has(bareNumber)) {
            return `[${bareNumber}](/sales/orders/${orderIdByNumber.get(bareNumber)})`;
        }
        if (bareNumber.startsWith('INV-') && invoiceIdByNumber.has(bareNumber)) {
            return `[${bareNumber}](/sales/invoices/${invoiceIdByNumber.get(bareNumber)})`;
        }
        return bareNumber;
    });
}
let AssistantChatService = AssistantChatService_1 = class AssistantChatService {
    constructor(config, tools, history, log) {
        this.config = config;
        this.tools = tools;
        this.history = history;
        this.log = log;
        this.logger = new common_1.Logger(AssistantChatService_1.name);
        this.client = new openai_1.default({
            apiKey: this.config.get('OPENAI_API_KEY'),
        });
        this.model =
            this.config.get('OPENAI_ASSISTANT_MODEL') ?? 'gpt-4o-mini';
    }
    async getHistory(companyId, storeId, userId) {
        return this.history.get(companyId, storeId, userId);
    }
    async prepareFinalCall(companyId, storeId, userId, userMessage) {
        const [priorTurns, goodExamples] = await Promise.all([
            this.history.get(companyId, storeId, userId),
            this.log.getGoodExamples(companyId),
        ]);
        const turns = [
            ...priorTurns,
            { role: 'user', content: userMessage },
        ];
        const messages = [
            { role: 'system', content: SYSTEM_PROMPT },
            ...buildGoodExampleMessages(goodExamples),
            ...turns.map((t) => ({ role: t.role, content: t.content })),
        ];
        const first = await this.client.chat.completions.create({
            model: this.model,
            messages,
            tools: assistant_tools_service_1.ASSISTANT_TOOL_SCHEMAS,
            tool_choice: 'auto',
        });
        const choice = first.choices[0];
        const toolCalls = choice.message.tool_calls;
        if (!toolCalls || toolCalls.length === 0) {
            return {
                messages,
                loggedToolCalls: [],
                earlyReply: choice.message.content ?? '',
            };
        }
        messages.push(choice.message);
        const loggedToolCalls = [];
        for (const call of toolCalls) {
            if (call.type !== 'function')
                continue;
            let args = {};
            try {
                args = JSON.parse(call.function.arguments || '{}');
            }
            catch {
                this.logger.warn(`Failed to parse tool arguments for ${call.function.name}`);
            }
            const result = await this.tools.runTool(call.function.name, args, {
                companyId,
                storeId,
            });
            loggedToolCalls.push({ name: call.function.name, args, result });
            messages.push({
                role: 'tool',
                tool_call_id: call.id,
                content: JSON.stringify(result),
            });
        }
        return { messages, loggedToolCalls, earlyReply: null };
    }
    async finish(companyId, storeId, userId, userMessage, reply, loggedToolCalls, startedAt) {
        const logId = await this.log.log({
            companyId,
            storeId,
            userId,
            userMessage,
            assistantReply: reply,
            toolCalls: loggedToolCalls.length > 0 ? loggedToolCalls : null,
            model: this.model,
            latencyMs: Date.now() - startedAt,
        });
        await this.history.append(companyId, storeId, userId, [
            { role: 'user', content: userMessage },
            { role: 'assistant', content: reply, logId },
        ]);
        return logId;
    }
    async chat(companyId, storeId, userId, userMessage) {
        const startedAt = Date.now();
        const { messages, loggedToolCalls, earlyReply } = await this.prepareFinalCall(companyId, storeId, userId, userMessage);
        if (earlyReply !== null) {
            const logId = await this.finish(companyId, storeId, userId, userMessage, earlyReply, loggedToolCalls, startedAt);
            return { message: earlyReply, logId };
        }
        const final = await this.client.chat.completions.create({
            model: this.model,
            messages,
        });
        const rawReply = final.choices[0].message.content ?? '';
        const reply = linkifyRecordMentions(rawReply, loggedToolCalls);
        const logId = await this.finish(companyId, storeId, userId, userMessage, reply, loggedToolCalls, startedAt);
        return { message: reply, logId };
    }
    async *chatStream(companyId, storeId, userId, userMessage) {
        const startedAt = Date.now();
        const { messages, loggedToolCalls, earlyReply } = await this.prepareFinalCall(companyId, storeId, userId, userMessage);
        if (earlyReply !== null) {
            const corrected = linkifyRecordMentions(earlyReply, loggedToolCalls);
            yield { token: earlyReply };
            if (corrected !== earlyReply)
                yield { correctedMessage: corrected };
            const logId = await this.finish(companyId, storeId, userId, userMessage, corrected, loggedToolCalls, startedAt);
            yield { logId };
            return;
        }
        const stream = await this.client.chat.completions.create({
            model: this.model,
            messages,
            stream: true,
        });
        let fullReply = '';
        for await (const chunk of stream) {
            const token = chunk.choices[0]?.delta?.content;
            if (token) {
                fullReply += token;
                yield { token };
            }
        }
        const corrected = linkifyRecordMentions(fullReply, loggedToolCalls);
        if (corrected !== fullReply)
            yield { correctedMessage: corrected };
        const logId = await this.finish(companyId, storeId, userId, userMessage, corrected, loggedToolCalls, startedAt);
        yield { logId };
    }
    async rateMessage(companyId, storeId, userId, logId, rating) {
        const ok = await this.log.rate(companyId, logId, rating);
        if (ok) {
            await this.history.updateFeedback(companyId, storeId, userId, logId, rating);
        }
        return ok;
    }
};
exports.AssistantChatService = AssistantChatService;
exports.AssistantChatService = AssistantChatService = AssistantChatService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService,
        assistant_tools_service_1.AssistantToolsService,
        assistant_history_service_1.AssistantHistoryService,
        assistant_log_service_1.AssistantLogService])
], AssistantChatService);
//# sourceMappingURL=assistant-chat.service.js.map