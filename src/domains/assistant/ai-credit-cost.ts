// Shared cost for every AI-generation call gated behind the
// `seoGeneration` plan feature (SEO copy, product content, category
// content) — one constant so all three stay in sync if the price changes,
// rather than three call sites each hardcoding the same number.
export const AI_GENERATION_CREDIT_COST = 10;
