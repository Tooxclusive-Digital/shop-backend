import { ConfigService } from '@nestjs/config';
import { GenerateSeoDto } from '../dto/generate-seo.dto';
export declare class SeoGenerationService {
    private readonly config;
    private readonly logger;
    private readonly client;
    private readonly model;
    constructor(config: ConfigService);
    generate(dto: GenerateSeoDto): Promise<{
        seoTitle: string;
        seoDescription: string;
    }>;
}
