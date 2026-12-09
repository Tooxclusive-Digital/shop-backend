// src/domains/subscriptions/credits/types/credits.types.ts
export type CreditChannel = 'email' | 'sms' | 'api' | 'ai';
export type CreditTransactionType = 'topup' | 'send' | 'refund' | 'adjustment';

/**
 * Credits one email costs: each campaign recipient and each abandoned-cart
 * reminder. The admin shows the same figure (EMAIL_CREDIT_COST there).
 */
export const EMAIL_CREDIT_COST = 4;
