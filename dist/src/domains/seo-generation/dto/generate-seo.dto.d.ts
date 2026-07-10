export type SeoEntityType = 'product' | 'category' | 'blogPost';
export declare class GenerateSeoDto {
    entityType: SeoEntityType;
    storeId: string;
    name?: string;
    description?: string;
    categoryNames?: string[];
    title?: string;
    excerpt?: string;
    content?: string;
}
