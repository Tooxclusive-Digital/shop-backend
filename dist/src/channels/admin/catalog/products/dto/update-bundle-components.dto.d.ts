export declare class BundleComponentDto {
    componentProductId: string;
    quantity: number;
}
export declare class UpdateBundleComponentsDto {
    items: BundleComponentDto[];
    discountPercent: number;
}
