import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { GenerateCategoryContentInput } from '../input/generate-category-content.type';
import { GeneratedCategoryContent } from '../input/generated-category-content.type';

const SYSTEM_PROMPT = `You are a copywriter for an e-commerce platform used by small and medium merchants in Nigeria. Given a collection's (category's) name, existing description, and optional parent collection, write on-page copy for the collection's storefront page.

Rules:
- description: 1-3 sentences of plain text (no HTML tags) summarizing what the collection is and what a shopper will find in it. Do not repeat the collection name more than once.
- afterContentHtml: rich HTML for a long-form "about this collection" section placed below the product grid. ALWAYS follow this exact structure, in this exact order:
  1. <h3> — a short, evocative heading for the collection (e.g. "Sheets for Your Sleep Sanctuary" style — benefit- or aspiration-led, not just the literal collection name).
  2. One intro paragraph (<p>, at least 80 words) expanding on that heading: what the collection covers, the breadth of products a shopper can expect, who it's for, and why this category matters to their space or routine. Written with warmth and confidence, not dry spec-sheet language.
  3. <h3> — a second heading introducing a benefits/features list (e.g. "Not Just [Category]:" or "Why This Collection:" style — adapt the phrasing to the category, do not reuse "Not Just Any Bedding" verbatim unless the category is literally bedding).
  4. <ul> with at least 4 <li> items — each a specific, concrete benefit or reason to shop the collection (comfort, durability, material quality, customization/variety, practical day-to-day impact). One idea per item, no sub-bullets.
  5. (Optional) a closing <p> inviting the shopper to explore related collections, written generically since related collection names are not provided.
  Always include at least one heading + list pairing — never respond with plain paragraphs alone. Minimum total length: 150 words across the whole afterContentHtml.
  Tone: warm, confident, benefit-led — evoke how the product improves the shopper's space, routine, or wellbeing, not just what it is. No emoji, no ALL CAPS, no unverifiable superlatives ("#1", "best in the world").
- Base all copy only on the information given. Never invent prices, certifications, materials, or specifications not present in the input — benefits can be reasonably inferred from the category (e.g. "sheets" implies comfort/sleep quality) but never invent concrete facts (thread counts, certifications, exact materials) that weren't given.
- Match the tone of the source content — a formal/B2B collection should not sound casual, and vice versa, but always keep the heading+list structure above regardless of tone.
- Respond with ONLY a JSON object of the exact shape: {"description": string, "afterContentHtml": string}`;

const MAX_FIELD_CHARS = 6000;

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildUserMessage(dto: GenerateCategoryContentInput): string {
  const lines = [`Collection name: ${dto.name}`];
  if (dto.description)
    lines.push(`Existing description: ${stripHtml(dto.description)}`);
  if (dto.parentName) lines.push(`Parent collection: ${dto.parentName}`);
  return lines.join('\n');
}

@Injectable()
export class CategoryContentGenerationService {
  private readonly logger = new Logger(CategoryContentGenerationService.name);
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(private readonly config: ConfigService) {
    this.client = new OpenAI({
      apiKey: this.config.get<string>('OPENAI_API_KEY'),
    });
    this.model =
      this.config.get<string>('OPENAI_ASSISTANT_MODEL') ?? 'gpt-4o-mini';
  }

  async generate(
    dto: GenerateCategoryContentInput,
  ): Promise<GeneratedCategoryContent> {
    const userMessage = buildUserMessage(dto);

    const completion = await this.client.chat.completions.create({
      model: this.model,
      response_format: { type: 'json_object' },
      temperature: 0.7,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    });

    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      this.logger.error(
        'OpenAI returned no content for category content generation',
      );
      throw new BadRequestException('Failed to generate collection content');
    }

    let parsed: Partial<GeneratedCategoryContent>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.logger.error(
        `Failed to parse category content generation response: ${raw}`,
      );
      throw new BadRequestException('Failed to generate collection content');
    }

    if (!parsed.description || !parsed.afterContentHtml) {
      throw new BadRequestException('Failed to generate collection content');
    }

    const clip = (value: string) =>
      value.length > MAX_FIELD_CHARS
        ? value.slice(0, MAX_FIELD_CHARS).trim()
        : value.trim();

    return {
      description: clip(parsed.description),
      afterContentHtml: clip(parsed.afterContentHtml),
    };
  }
}
