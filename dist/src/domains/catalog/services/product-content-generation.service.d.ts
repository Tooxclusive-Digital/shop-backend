import { ConfigService } from '@nestjs/config';
import { GenerateProductContentDto } from '../dtos/products/generate-product-content.dto';
export type GeneratedProductContent = {
    description: string;
    details: string;
    howItFeelsAndLooks: string;
    whyYouWillLoveIt: string;
};
export declare class ProductContentGenerationService {
    private readonly config;
    private readonly logger;
    private readonly client;
    private readonly model;
    constructor(config: ConfigService);
    generate(dto: GenerateProductContentDto): Promise<GeneratedProductContent>;
}
