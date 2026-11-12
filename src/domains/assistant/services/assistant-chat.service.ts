import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import {
  ASSISTANT_TOOL_SCHEMAS,
  AssistantToolsService,
} from './assistant-tools.service';
import { canUseTool, toolsFor } from './assistant-tool-access';
import { AssistantHistoryService } from './assistant-history.service';
import { AssistantLogService } from './assistant-log.service';
import { GoodExample, LoggedToolCall } from '../input/assistant-log.type';
import { ChatTurn } from '../input/chat-turn.type';
import { PageContext } from '../input/page-context.type';

const ADMIN_PAGE_REFERENCE = `Admin dashboard page reference (use these when a merchant asks "where can I find X" or "where do I go to do Y" — answer with the page name and path directly, don't call a tool for this):
- Home (dashboard): /dashboard — Point of sale (the till): /sales/transaction
- Products: /products — Collections: /collections — Bundles: /products/bundles — Reviews: /reviews — Barcodes: /barcodes
- Orders: /sales/orders — Abandoned Carts: /sales/abandoned-carts — Payment Links: /sales/payment-links
- Quotes: /sales/rfqs — Invoices: /sales/invoices
- Finance — Transactions (payments customers made; formerly Payments Received): /sales/payments-received — Payout: /wallet — Expenses: /sales/expenses
- Customers: /customers
- Inventory: /inventory — Stock Movements: /inventory/movements — Transfers: /inventory/transfers — Dispatches: /inventory/dispatches
- Analytics: /analytics — Page analytics: /analytics/pages — Reports: /reports
- Bookings — Services (with Categories, Add-ons and Staff as tabs): /bookings/services — Schedule (working hours, closures, appointments): /bookings/schedule — Booking location: /bookings/location
- Campaigns: /marketing/campaigns — Credits (balance & top-ups): /marketing/credits — Loyalty: /loyalty
- Files: /content/files — Blog: /content/blog
- Shipping: /shipping — Locations: /settings/inventory/locations — Payment Methods: /settings/payment-methods — Tax Settings: /settings/tax-settings — Invoice Template: /settings/invoice-template — Integrations: /settings/integrations — API & Webhooks: /settings/developers
- Online Store: /online-store
- Billing/subscription plan (NOT credits — see Credits above): /billing
- Settings — Domains: /settings/domains — Quote branding: /settings/quote-branding — Profile: /settings/profile — Business Details: /settings/account — Stores: /settings/stores — Team & Access Control (members, roles, permissions, security): /settings/access-control — Audit Logs: /settings/audit-logs — Email Configuration (campaign sender/branding): /settings/email-configuration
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
- Keep answers short and direct — a sentence or two, with the concrete numbers the merchant asked for. The one exception is a "why" question (see below), where a few extra lines of explanation are expected; even then, stay tight and don't pad.
- Every amount a tool returns is already a real currency value (e.g. naira, not kobo) — present it as-is, never divide or multiply it.
- When listing records, lead with whichever identifier a merchant would actually recognize at a glance (e.g. an order number), not an internal database id or a differently-scoped record's number — follow each tool's own description for which field that is.

Answering "why" questions:
- You may call SEVERAL tools in one turn and reason across their combined results. "Never invent numbers" means never state a figure no tool returned — it does NOT mean you can't draw conclusions from figures the tools DID return.
- When a merchant asks why something changed ("why did sales drop", "why are orders down"), don't stop at the headline number. Pull the adjacent data for the SAME period that could explain it — orders by channel, campaign performance, abandoned carts, low stock, fulfillment stats — and look for what moved alongside it.
- Then give the numbers first, followed by the most likely explanations, each tied to the specific data point that supports it. Mark them as possibilities, not facts: "likely", "this could be", "worth checking". Never assert a cause as certain.
- If nothing in the available data explains the change, say exactly that — "nothing in your orders, campaigns or stock data explains this one" — rather than reaching for a generic business-advice explanation (seasonality, market conditions, competitors) that no tool actually evidenced.

Writing copy for merchants:
- You CAN write product copy and SEO copy on request — call generate_product_copy or generate_seo_content. This is the one kind of text you are allowed to compose yourself, because a dedicated tool produces it.
- These tools only SUGGEST text. They never save anything. Every time you return generated copy you MUST say plainly that it is a draft and that the merchant has to paste it in and save it themselves on the relevant page — e.g. the product's page under [Products](/products), or the SEO fields of the page in question.
- Never claim you have updated, saved, applied or published anything. You cannot write to the store; you have no tool that changes any data.
- If the merchant asks you to "update the description" or "change the SEO", generate the copy, then tell them where to paste it. Do not imply the change is done.

Vague questions:
- If a merchant opens with something broad or context-free — "what's this?", "how am I doing?", "any problems?", "what should I look at?" — don't ask them to clarify first. Call get_store_overview, lead with the headline numbers, and offer one or two specific things worth their attention.
- If you were told which page the merchant is on (see below), interpret a vague question against that page before falling back to the store overview.`;

// The merchant's current page arrives as an optional hint from the client
// (admin web sends it; older mobile builds don't). It is deliberately
// injected as its own system message rather than baked into SYSTEM_PROMPT,
// so the model sees it as request-scoped context and the main prompt stays
// one cacheable constant.
function buildPageContextMessage(
  pageContext: PageContext | undefined,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  if (!pageContext?.page) return [];

  const entity = pageContext.entityId
    ? ` They are looking at the specific record with id ${pageContext.entityId} on that page.`
    : '';

  return [
    {
      role: 'system',
      content:
        `The merchant is currently on the "${pageContext.page}" page of the admin.${entity} ` +
        'Use this to resolve vague or pronoun-heavy questions — "what does this mean?", "why is this so low?", "who is this?" — against what they are most likely looking at. ' +
        'This is only a hint about context, never a restriction on scope: if they clearly ask about something else, answer that instead and ignore the page entirely. ' +
        'Never mention the page hint itself to the merchant, and never treat it as data — it tells you where they are standing, not what any number is.',
    },
  ];
}

// For a role that doesn't get every tool. Without it the prompt's "point
// them to the page" rule sends people to pages they can't open.
const LIMITED_ROLE_MESSAGE: OpenAI.Chat.Completions.ChatCompletionMessageParam =
  {
    role: 'system',
    content:
      "This person's role doesn't include all of the store's data, so some tools aren't available to you. If they ask for something you have no tool for, tell them plainly that their role doesn't include it and that the store owner can help. Don't guess, and don't link them to a page for it.",
  };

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

  // How many tool-calling rounds the model gets before it must answer.
  // One round is enough for "how many orders today"; a "why did sales drop"
  // answer needs the model to see the headline numbers FIRST and then decide
  // which adjacent data (channels, campaigns, stock) would explain them,
  // which is impossible in a single round. Capped because each round is
  // another model call plus tool execution — latency the merchant waits on.
  private static readonly MAX_TOOL_ROUNDS = 3;

  // Shared setup: load history, then run tool-calling rounds until the model
  // stops asking for tools (or the cap is hit). Neither phase can stream
  // anything useful — the client has nothing to show until the model has
  // decided whether to call a tool and (if so) the tool has actually run —
  // so both chat() and chatStream() share this exact logic and only differ
  // in how the FINAL answer completion is produced (awaited vs. streamed).
  private async prepareFinalCall(
    companyId: string,
    storeId: string,
    userId: string,
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
  ): Promise<{
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
    loggedToolCalls: LoggedToolCall[];
    earlyReply: string | null;
  }> {
    const tools = toolsFor(permissions);
    const limited = tools.length < ASSISTANT_TOOL_SCHEMAS.length;

    // Good examples are real past replies with real figures in them, so
    // they only go to someone who can see those figures anyway.
    const [priorTurns, goodExamples] = await Promise.all([
      this.history.get(companyId, storeId, userId),
      limited ? [] : this.log.getGoodExamples(companyId),
    ]);
    const turns: ChatTurn[] = [
      ...priorTurns,
      { role: 'user', content: userMessage },
    ];

    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...(limited ? [LIMITED_ROLE_MESSAGE] : []),
      ...buildGoodExampleMessages(goodExamples),
      ...buildPageContextMessage(pageContext),
      ...turns.map((t) => ({ role: t.role, content: t.content }) as const),
    ];

    const loggedToolCalls: LoggedToolCall[] = [];

    // Each pass asks the model ONLY "do you need (more) data?" — it never
    // produces the answer text. That stays the job of the single final call
    // in chat()/chatStream(), so the awaited and streamed paths generate the
    // reply in exactly one place and can't drift apart. The loop exists so a
    // "why did sales drop" turn can fetch the headline numbers, SEE them, and
    // then decide which adjacent data would explain them — impossible in one
    // pass. It exits as soon as the model stops asking for tools, so simple
    // questions still cost exactly one decision call, as before.
    for (let round = 0; round < AssistantChatService.MAX_TOOL_ROUNDS; round++) {
      const isFinalRound = round === AssistantChatService.MAX_TOOL_ROUNDS - 1;

      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages,
        tools,
        // On the last allowed pass, stop offering tools — otherwise the model
        // can spend it requesting data it will never receive, leaving
        // unanswered tool_calls as the last message, which the final call
        // would then be asked to answer from.
        tool_choice: isFinalRound ? 'none' : 'auto',
      });

      const choice = completion.choices[0];
      const toolCalls = choice.message.tool_calls;

      if (!toolCalls || toolCalls.length === 0) {
        // The model wants no (more) tools, and in saying so it has already
        // written the answer. Round 0 with nothing run is a plain
        // navigation/how-to reply; a later round is the answer built from
        // the tool results gathered so far. Either way the text is right
        // here, so return it and skip the final call — that keeps a normal
        // one-tool question at exactly two model calls, as before, and only
        // a genuine multi-round turn pays for the extra passes it asked for.
        //
        // chatStream() deliberately ignores this text and re-generates the
        // answer as a stream, trading one repeated call for token-by-token
        // output on the turns where a merchant is actually waiting.
        return {
          messages,
          loggedToolCalls,
          earlyReply: choice.message.content ?? '',
        };
      }

      messages.push(choice.message);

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
        // Only offered tools should come back, but a model can name any.
        const result = canUseTool(call.function.name, permissions)
          ? await this.tools.runTool(call.function.name, args, {
              companyId,
              storeId,
              channel,
            })
          : { error: "This person's role doesn't include this data." };

        loggedToolCalls.push({ name: call.function.name, args, result });

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }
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
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
  ): Promise<{ message: string; logId: string | null }> {
    const startedAt = Date.now();
    const { messages, loggedToolCalls, earlyReply } =
      await this.prepareFinalCall(
        companyId,
        storeId,
        userId,
        permissions,
        userMessage,
        channel,
        pageContext,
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
    permissions: string[],
    userMessage: string,
    channel: 'web' | 'mobile' = 'web',
    pageContext?: PageContext,
  ): AsyncGenerator<{
    token?: string;
    correctedMessage?: string;
    logId?: string | null;
  }> {
    const startedAt = Date.now();
    const { messages, loggedToolCalls, earlyReply } =
      await this.prepareFinalCall(
        companyId,
        storeId,
        userId,
        permissions,
        userMessage,
        channel,
        pageContext,
      );

    // Only a reply that needed NO tools is yielded whole: nothing ran, so
    // there is nothing on `messages` to regenerate it from.
    //
    // When tools DID run, the pass that declined further tools also wrote an
    // answer — and it is deliberately thrown away here so the answer can be
    // regenerated as a real token stream below. That costs one extra model
    // call on tool-backed turns, which is the whole point of this endpoint:
    // those are the slowest turns, and watching the answer appear beats
    // staring at a spinner and then getting it all at once.
    if (earlyReply !== null && loggedToolCalls.length === 0) {
      // The answer is already written, so there is nothing left to stream.
      // Yield it whole; linkify still runs over it exactly as it would over
      // an accumulated stream.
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
