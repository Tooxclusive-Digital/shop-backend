export type HowToGuide = {
    id: string;
    title: string;
    keywords: string[];
    route: string;
    steps: string[];
    gotchas: string | null;
};
export declare const HOW_TO_GUIDES: HowToGuide[];
