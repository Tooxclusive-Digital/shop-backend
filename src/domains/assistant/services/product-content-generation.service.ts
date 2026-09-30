import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { GenerateProductContentInput } from '../input/generate-product-content.type';
import { GeneratedProductContent } from '../input/generated-product-content.type';

const SYSTEM_PROMPT = `You are a product copywriter for an e-commerce platform used by small and medium merchants in Nigeria. Given a product's name, existing description, and categories, write on-page marketing copy for the product detail page.

Rules:
- description: 2-4 sentences of rich HTML (wrapped in <p> tags) introducing the product — what it is and its main appeal. Do not repeat the product name more than once.
- details: A short HTML unordered list (<ul><li>...</li></ul>) of concrete specifications or facts (material, size, capacity, care instructions, etc.) — only include details that can be reasonably inferred from the input. Do not invent numbers, dimensions, or materials not implied by the input.
- howItFeelsAndLooks: 2-4 short lines (plain text, one idea per line, no bullets) describing the sensory experience or how the product is used in practice.
- whyYouWillLoveIt: 3-5 short lines (plain text, one idea per line, no bullets) of compelling, specific reasons to buy — benefits, not generic hype.
- Base all copy only on the information given. Never invent prices, warranties, certifications, or claims not present in the input.
- No emoji, no ALL CAPS, no "#1" or "guaranteed"-style unverifiable claims.
- Match the tone of the source content — formal products should not sound casual, and vice versa.
- If the input lists bundle contents, the product is a set sold together at one price: describe the set as a whole and what each included item brings to it, and list the included items in details. Only mention the items listed; never add others.
- Respond with ONLY a JSON object of the exact shape: {"description": string, "details": string, "howItFeelsAndLooks": string, "whyYouWillLoveIt": string}`;

const MAX_FIELD_CHARS = 2000;

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildUserMessage(dto: GenerateProductContentInput): string {
  const lines = [`Product name: ${dto.name}`];
  if (dto.description)
    lines.push(`Existing description: ${stripHtml(dto.description)}`);
  if (dto.categoryNames?.length)
    lines.push(`Categories: ${dto.categoryNames.join(', ')}`);
  if (dto.bundleItems?.length)
    lines.push(
      `Bundle contents (sold together at one price): ${dto.bundleItems.join('; ')}`,
    );
  return lines.join('\n');
}

@Injectable()
export class ProductContentGenerationService {
  private readonly logger = new Logger(ProductContentGenerationService.name);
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
    dto: GenerateProductContentInput,
  ): Promise<GeneratedProductContent> {
    const userMessage = buildUserMessage(dto);

    const completion = await this.client.chat.completions.create({
      model: this.model,
      response_format: { type: 'json_object' },
      temperature: 0.7,
      max_tokens: 800,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    });

    const raw = completion.choices[0]?.message?.content;
    if (!raw) {
      this.logger.error(
        'OpenAI returned no content for product content generation',
      );
      throw new BadRequestException('Failed to generate product content');
    }

    let parsed: Partial<GeneratedProductContent>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.logger.error(
        `Failed to parse product content generation response: ${raw}`,
      );
      throw new BadRequestException('Failed to generate product content');
    }

    if (
      !parsed.description ||
      !parsed.details ||
      !parsed.howItFeelsAndLooks ||
      !parsed.whyYouWillLoveIt
    ) {
      throw new BadRequestException('Failed to generate product content');
    }

    const clip = (value: string) =>
      value.length > MAX_FIELD_CHARS
        ? value.slice(0, MAX_FIELD_CHARS).trim()
        : value.trim();

    return {
      description: clip(parsed.description),
      details: clip(parsed.details),
      howItFeelsAndLooks: clip(parsed.howItFeelsAndLooks),
      whyYouWillLoveIt: clip(parsed.whyYouWillLoveIt),
    };
  }
}
