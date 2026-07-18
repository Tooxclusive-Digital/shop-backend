export type AudienceType = 'all' | 'customers' | 'subscribers';

export type ResolvedAudience = {
  emails: string[];
  count: number;
};
