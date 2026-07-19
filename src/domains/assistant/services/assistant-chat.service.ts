import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import {
  ASSISTANT_TOOL_SCHEMAS,
  AssistantToolsService,
} from './assistant-tools.service';
import { AssistantHistoryService } from './assistant-history.service';
import { AssistantLogService } from './assistant-log.service';
import { GoodExample, LoggedToolCall } from '../input/assistant-log.type';
import { ChatTurn } from '../input/chat-turn.type';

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

// Turns manually-rated "good" past replies into a few-shot preamble. These
// are a STYLE reference (tone, format, brevity) only — the example
// answers' own numbers are frozen at whatever they were when rated, so the
// wrapper text makes explicit they must never be treated as current data.
function buildGoodExampleMessages(
  examples: GoodExample[],
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  if (examples.length === 0) return [];

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    {
      role: 'system',
      content:
        'The following are past merchant questions and REAL Zuri replies that were manually reviewed and marked as good examples of tone, format, and brevity. Match their STYLE. Their numbers are old snapshots, not current data — never repeat or reuse the actual figures in them, always answer fresh questions using the tools provided.',
    },
  ];

  for (const ex of examples) {
    messages.push({ role: 'user', content: ex.userMessage });
    messages.push({ role: 'assistant', content: ex.assistantReply });
  }

  return messages;
}

// The model is instructed (via tool descriptions + system prompt) to link
// every order/invoice number it mentions, but gpt-4o-mini doesn't always
// comply — so correctness can't depend on the model alone. This rewrites the
// FINAL text deterministically from the tools' own raw results (which always
// carry the ids), turning any bare "ORD-000097"/"INV-000042" mention that
// isn't already inside a markdown link into one, e.g.
// [ORD-000097](/sales/orders/<id>). A record number already inside an
// existing [text](url) link is left alone so it's never double-linked.
function linkifyRecordMentions(
  reply: string,
  loggedToolCalls: LoggedToolCall[],
): string {
  const orderIdByNumber = new Map<string, string>();
  const invoiceIdByNumber = new Map<string, string>();

  const collectFromRow = (row: unknown) => {
    if (!row || typeof row !== 'object') return;
    const r = row as Record<string, unknown>;
    if (typeof r.orderNumber === 'string' && typeof r.id === 'string') {
      orderIdByNumber.set(r.orderNumber, r.id);
    }
    if (typeof r.orderNumber === 'string' && typeof r.orderId === 'string') {
      orderIdByNumber.set(r.orderNumber, r.orderId);
    }
    if (
      typeof r.invoiceNumber === 'string' &&
      typeof r.invoiceId === 'string'
    ) {
      invoiceIdByNumber.set(r.invoiceNumber, r.invoiceId);
    }
  };

  for (const call of loggedToolCalls) {
    const result = call.result;
    if (Array.isArray(result)) {
      result.forEach(collectFromRow);
    } else {
      collectFromRow(result);
    }
  }

  if (orderIdByNumber.size === 0 && invoiceIdByNumber.size === 0) {
    return reply;
  }

  // Matches a record number that is NOT already the link text of a markdown
  // link, i.e. not preceded by "[...](" — done via a manual scan rather than
  // a single lookbehind regex so it works regardless of JS engine support.
  const pattern = /(\[[^\]]*\]\([^)]*\))|(ORD-\d+|INV-\d+)/g;

  return reply.replace(pattern, (match, existingLink, bareNumber) => {
    if (existingLink) return existingLink;

    if (bareNumber.startsWith('ORD-') && orderIdByNumber.has(bareNumber)) {
      return `[${bareNumber}](/sales/orders/${orderIdByNumber.get(bareNumber)})`;
    }
    if (bareNumber.startsWith('INV-') && invoiceIdByNumber.has(bareNumber)) {
      return `[${bareNumber}](/sales/invoices/${invoiceIdByNumber.get(bareNumber)})`;
    }
    return bareNumber;
  });
}

@Injectable()
export class AssistantChatService {
  private readonly logger = new Logger(AssistantChatService.name);
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(
    private readonly config: ConfigService,
    private readonly tools: AssistantToolsService,
    private readonly history: AssistantHistoryService,
    private readonly log: AssistantLogService,
  ) {
    this.client = new OpenAI({
      apiKey: this.config.get<string>('OPENAI_API_KEY'),
    });
    this.model =
      this.config.get<string>('OPENAI_ASSISTANT_MODEL') ?? 'gpt-4o-mini';
  }

  async getHistory(
    companyId: string,
    storeId: string,
    userId: string,
  ): Promise<ChatTurn[]> {
    return this.history.get(companyId, storeId, userId);
  }

  // Shared setup: load history, run the tool-decision call, execute any
  // requested tools. Neither of these phases can stream anything useful —
  // the client has nothing to show until the model has decided whether to
  // call a tool and (if so) the tool has actually run — so both chat() and
  // chatStream() share this exact logic and only differ in how the FINAL
  // answer completion is produced (awaited vs. streamed).
  private async prepareFinalCall(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
  ): Promise<{
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
    loggedToolCalls: LoggedToolCall[];
    earlyReply: string | null;
  }> {
    const [priorTurns, goodExamples] = await Promise.all([
      this.history.get(companyId, storeId, userId),
      this.log.getGoodExamples(companyId),
    ]);
    const turns: ChatTurn[] = [
      ...priorTurns,
      { role: 'user', content: userMessage },
    ];

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...buildGoodExampleMessages(goodExamples),
      ...turns.map((t) => ({ role: t.role, content: t.content }) as const),
    ];

    const first = await this.client.chat.completions.create({
      model: this.model,
      messages,
      tools: ASSISTANT_TOOL_SCHEMAS,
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

    const loggedToolCalls: LoggedToolCall[] = [];

    for (const call of toolCalls) {
      if (call.type !== 'function') continue;

      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || '{}');
      } catch {
        this.logger.warn(
          `Failed to parse tool arguments for ${call.function.name}`,
        );
      }

      // companyId/storeId always come from the authenticated request, never
      // from the model's own arguments — prevents a prompt-injected message
      // from asking the assistant to read another company's data.
      const result = await this.tools.runTool(call.function.name, args, {
        companyId,
        storeId,
        channel,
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

  // Returns the logId from AssistantLogService so callers can hand it back
  // to the client for thumbs up/down feedback on this exact turn. Returns
  // null if logging failed — the chat response itself must never fail
  // because of a logging error, so this can't throw.
  private async finish(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
    reply: string,
    loggedToolCalls: LoggedToolCall[],
    startedAt: number,
  ): Promise<string | null> {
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

  async chat(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
  ): Promise<{ message: string; logId: string | null }> {
    const startedAt = Date.now();
    const { messages, loggedToolCalls, earlyReply } =
      await this.prepareFinalCall(
        companyId,
        storeId,
        userId,
        userMessage,
        channel,
      );

    if (earlyReply !== null) {
      const logId = await this.finish(
        companyId,
        storeId,
        userId,
        userMessage,
        earlyReply,
        loggedToolCalls,
        startedAt,
      );

      return { message: earlyReply, logId };
    }

    const final = await this.client.chat.completions.create({
      model: this.model,
      messages,
    });

    const rawReply = final.choices[0].message.content ?? '';
    const reply = linkifyRecordMentions(rawReply, loggedToolCalls);
    const logId = await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      reply,
      loggedToolCalls,
      startedAt,
    );

    return { message: reply, logId };
  }

  // Same as chat(), but the FINAL answer streams token-by-token instead of
  // being awaited as one lump reply — makes the reply feel far faster in
  // the UI even though total server-side time is roughly the same (the
  // tool-decision phase before this can't stream anything useful, so this
  // generator's first yield still only happens after that phase completes).
  //
  // logId is yielded as its OWN final event (after any correctedMessage),
  // so the client only attaches feedback buttons once it also has the
  // final, corrected text to match them to.
  async *chatStream(
    companyId: string,
    storeId: string,
    userId: string,
    userMessage: string,
  ): AsyncGenerator<{
    token?: string;
    correctedMessage?: string;
    logId?: string | null;
  }> {
    const startedAt = Date.now();
    const { messages, loggedToolCalls, earlyReply } =
      await this.prepareFinalCall(companyId, storeId, userId, userMessage);

    if (earlyReply !== null) {
      // Nothing to stream — the model answered without needing the final
      // call at all (e.g. a plain "where can I find X" navigation answer
      // resolved on the first pass). Yield it whole so the client still
      // gets a response.
      const corrected = linkifyRecordMentions(earlyReply, loggedToolCalls);
      yield { token: earlyReply };
      if (corrected !== earlyReply) yield { correctedMessage: corrected };
      const logId = await this.finish(
        companyId,
        storeId,
        userId,
        userMessage,
        corrected,
        loggedToolCalls,
        startedAt,
      );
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

    // The model doesn't reliably link every order/invoice/payment it
    // mentions despite being instructed to, so the tokens streamed above may
    // already be wrong — this final pass rewrites bare record numbers into
    // markdown links deterministically from the tool results themselves and
    // sends the corrected full text as one last event for the client to
    // swap in, rather than trusting what was just streamed.
    const corrected = linkifyRecordMentions(fullReply, loggedToolCalls);
    if (corrected !== fullReply) yield { correctedMessage: corrected };

    const logId = await this.finish(
      companyId,
      storeId,
      userId,
      userMessage,
      corrected,
      loggedToolCalls,
      startedAt,
    );
    yield { logId };
  }

  // Called by the feedback endpoint. Thin passthrough so the controller
  // doesn't need to talk to AssistantLogService directly.
  async rateMessage(
    companyId: string,
    storeId: string,
    userId: string,
    logId: string,
    rating: 'good' | 'bad',
  ): Promise<boolean> {
    const ok = await this.log.rate(companyId, logId, rating);
    if (ok) {
      await this.history.updateFeedback(
        companyId,
        storeId,
        userId,
        logId,
        rating,
      );
    }
    return ok;
  }
}
