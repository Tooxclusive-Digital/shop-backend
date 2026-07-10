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
var SeoGenerationService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SeoGenerationService = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const openai_1 = require("openai");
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
function stripHtml(input) {
    return input
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function buildUserMessage(dto) {
    if (dto.entityType === 'product') {
        if (!dto.name) {
            throw new common_1.BadRequestException('name is required for product SEO generation');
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
            throw new common_1.BadRequestException('name is required for category SEO generation');
        }
        const lines = [`Collection name: ${dto.name}`];
        if (dto.description)
            lines.push(`Description: ${stripHtml(dto.description)}`);
        return lines.join('\n');
    }
    if (!dto.title) {
        throw new common_1.BadRequestException('title is required for blog post SEO generation');
    }
    const lines = [`Blog post title: ${dto.title}`];
    if (dto.excerpt)
        lines.push(`Excerpt: ${stripHtml(dto.excerpt)}`);
    if (dto.content) {
        lines.push(`Content: ${stripHtml(dto.content).slice(0, MAX_CONTENT_CHARS)}`);
    }
    return lines.join('\n');
}
function clip(value, max) {
    return value.length > max ? value.slice(0, max).trim() : value;
}
let SeoGenerationService = SeoGenerationService_1 = class SeoGenerationService {
    constructor(config) {
        this.config = config;
        this.logger = new common_1.Logger(SeoGenerationService_1.name);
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
            max_tokens: 300,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: userMessage },
            ],
        });
        const raw = completion.choices[0]?.message?.content;
        if (!raw) {
            this.logger.error('OpenAI returned no content for SEO generation');
            throw new common_1.BadRequestException('Failed to generate SEO copy');
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            this.logger.error(`Failed to parse SEO generation response: ${raw}`);
            throw new common_1.BadRequestException('Failed to generate SEO copy');
        }
        if (!parsed.seoTitle || !parsed.seoDescription) {
            throw new common_1.BadRequestException('Failed to generate SEO copy');
        }
        return {
            seoTitle: clip(parsed.seoTitle.trim(), MAX_TITLE_LENGTH),
            seoDescription: clip(parsed.seoDescription.trim(), MAX_DESCRIPTION_LENGTH),
        };
    }
};
exports.SeoGenerationService = SeoGenerationService;
exports.SeoGenerationService = SeoGenerationService = SeoGenerationService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService])
], SeoGenerationService);
//# sourceMappingURL=seo-generation.service.js.map