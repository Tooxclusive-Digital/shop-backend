import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { GenerateSeoInput } from '../input/generate-seo.type';

const SYSTEM_PROMPT = `You are an SEO copywriter for an e-commerce and content platform used by small and medium merchants in Nigeria. Given the details of a store's product, collection, or blog post, write a search-engine-optimized title and meta description for it.

Rules:
- seoTitle: 50-60 characters. Lead with the most important keyword or product/collection name. Do not pad with generic words like "Buy Now" or "Best Price" unless naturally relevant. No ALL CAPS, no emoji, no surrounding quotes.
- seoDescription: 150-160 characters. Written as a complete, compelling sentence (or two) that accurately summarizes what the page offers and gives a reader a clear reason to click. Include the primary keyword naturally once. No clickbait, no unverifiable claims ("#1", "guaranteed", "best in the world"), no emoji, no surrounding quotes.
- Base the copy only on the information given. Never invent prices, specifications, locations, or promises not present in the input.
- Match the tone of the source content — a formal B2B product should not sound casual, and vice versa.
- Respond with ONLY a JSON object of the exact shape: {"seoTitle": string, "seoDescription": string}`;

const MAX_TITLE_LENGTH = 70;
const MAX_DESCRIPTION_LENGTH = 160;
const MAX_CONTENT_CHARS = 2000;

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildUserMessage(dto: GenerateSeoInput): string {
  if (dto.entityType === 'product') {
    if (!dto.name) {
      throw new BadRequestException(
        'name is required for product SEO generation',
      );
    }
    const lines = [`Product name: ${dto.name}`];
    if (dto.description)
      lines.push(`Description: ${stripHtml(dto.description)}`);
    if (dto.categoryNames?.length)
      lines.push(`Categories: ${dto.categoryNames.join(', ')}`);
    return lines.join('\n');
  }

  if (dto.entityType === 'category') {
    if (!dto.name) {
      throw new BadRequestException(
        'name is required for category SEO generation',
      );
    }
    const lines = [`Collection name: ${dto.name}`];
    if (dto.description)
      lines.push(`Description: ${stripHtml(dto.description)}`);
    return lines.join('\n');
  }

  // blogPost
  if (!dto.title) {
    throw new BadRequestException(
      'title is required for blog post SEO generation',
    );
  }
  const lines = [`Blog post title: ${dto.title}`];
  if (dto.excerpt) lines.push(`Excerpt: ${stripHtml(dto.excerpt)}`);
  if (dto.content) {
    lines.push(
      `Content: ${stripHtml(dto.content).slice(0, MAX_CONTENT_CHARS)}`,
    );
  }
  return lines.join('\n');
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max).trim() : value;
}

@Injectable()
export class SeoGenerationService {
  private readonly logger = new Logger(SeoGenerationService.name);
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
    dto: GenerateSeoInput,
  ): Promise<{ seoTitle: string; seoDescription: string }> {
    const userMessage = buildUserMessage(dto);

    const completion = await this.client.chat.completions.create({
      model: this.model,
      response_format: { type: 'json_object' },
      temperature: 0.7,
      max_tokens: 300,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    });

    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      this.logger.error('OpenAI returned no content for SEO generation');
      throw new BadRequestException('Failed to generate SEO copy');
    }

    let parsed: { seoTitle?: string; seoDescription?: string };
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.logger.error(`Failed to parse SEO generation response: ${raw}`);
      throw new BadRequestException('Failed to generate SEO copy');
    }

    if (!parsed.seoTitle || !parsed.seoDescription) {
      throw new BadRequestException('Failed to generate SEO copy');
    }

    return {
      seoTitle: clip(parsed.seoTitle.trim(), MAX_TITLE_LENGTH),
      seoDescription: clip(
        parsed.seoDescription.trim(),
        MAX_DESCRIPTION_LENGTH,
      ),
    };
  }
}
