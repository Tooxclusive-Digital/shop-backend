import { BaseController } from "../../../infrastructure/interceptor/base.controller";
import { SeoGenerationService } from "../../../domains/seo-generation/services/seo-generation.service";
import { GenerateSeoDto } from "../../../domains/seo-generation/dto/generate-seo.dto";
export declare class SeoController extends BaseController {
    private readonly seoGeneration;
    constructor(seoGeneration: SeoGenerationService);
    generate(dto: GenerateSeoDto): Promise<{
        seoTitle: string;
        seoDescription: string;
    }>;
}
