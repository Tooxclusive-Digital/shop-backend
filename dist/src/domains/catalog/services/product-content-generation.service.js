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
var ProductContentGenerationService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProductContentGenerationService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const openai_1 = require("openai");
const SYSTEM_PROMPT = `You are a product copywriter for an e-commerce platform used by small and medium merchants in Nigeria. Given a product's name, existing description, and categories, write on-page marketing copy for the product detail page.

Rules:
- description: 2-4 sentences of rich HTML (wrapped in <p> tags) introducing the product — what it is and its main appeal. Do not repeat the product name more than once.
- details: A short HTML unordered list (<ul><li>...</li></ul>) of concrete specifications or facts (material, size, capacity, care instructions, etc.) — only include details that can be reasonably inferred from the input. Do not invent numbers, dimensions, or materials not implied by the input.
- howItFeelsAndLooks: 2-4 short lines (plain text, one idea per line, no bullets) describing the sensory experience or how the product is used in practice.
- whyYouWillLoveIt: 3-5 short lines (plain text, one idea per line, no bullets) of compelling, specific reasons to buy — benefits, not generic hype.
- Base all copy only on the information given. Never invent prices, warranties, certifications, or claims not present in the input.
- No emoji, no ALL CAPS, no "#1" or "guaranteed"-style unverifiable claims.
- Match the tone of the source content — formal products should not sound casual, and vice versa.
- Respond with ONLY a JSON object of the exact shape: {"description": string, "details": string, "howItFeelsAndLooks": string, "whyYouWillLoveIt": string}`;
const MAX_FIELD_CHARS = 2000;
function stripHtml(input) {
    return input
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function buildUserMessage(dto) {
    const lines = [`Product name: ${dto.name}`];
    if (dto.description)
        lines.push(`Existing description: ${stripHtml(dto.description)}`);
    if (dto.categoryNames?.length)
        lines.push(`Categories: ${dto.categoryNames.join(', ')}`);
    return lines.join('\n');
}
let ProductContentGenerationService = ProductContentGenerationService_1 = class ProductContentGenerationService {
    constructor(config) {
        this.config = config;
        this.logger = new common_1.Logger(ProductContentGenerationService_1.name);
        this.client = new openai_1.default({
            apiKey: this.config.get('OPENAI_API_KEY'),
        });
        this.model =
            this.config.get('OPENAI_ASSISTANT_MODEL') ?? 'gpt-4o-mini';
    }
    async generate(dto) {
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
            this.logger.error('OpenAI returned no content for product content generation');
            throw new common_1.BadRequestException('Failed to generate product content');
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            this.logger.error(`Failed to parse product content generation response: ${raw}`);
            throw new common_1.BadRequestException('Failed to generate product content');
        }
        if (!parsed.description ||
            !parsed.details ||
            !parsed.howItFeelsAndLooks ||
            !parsed.whyYouWillLoveIt) {
            throw new common_1.BadRequestException('Failed to generate product content');
        }
        const clip = (value) => value.length > MAX_FIELD_CHARS
            ? value.slice(0, MAX_FIELD_CHARS).trim()
            : value.trim();
        return {
            description: clip(parsed.description),
            details: clip(parsed.details),
            howItFeelsAndLooks: clip(parsed.howItFeelsAndLooks),
            whyYouWillLoveIt: clip(parsed.whyYouWillLoveIt),
        };
    }
};
exports.ProductContentGenerationService = ProductContentGenerationService;
exports.ProductContentGenerationService = ProductContentGenerationService = ProductContentGenerationService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService])
], ProductContentGenerationService);
//# sourceMappingURL=product-content-generation.service.js.map