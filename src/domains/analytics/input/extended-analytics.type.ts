export type CompareMode = 'wow' | 'mom' | 'yoy' | 'custom';

export type AnalyticsRange = {
  from: Date;
  to: Date;
};

export type ExtendedAnalyticsArgs = {
  companyId: string;
  storeId?: string | null;
  from: Date;
  to: Date;
  compareMode?: CompareMode;
  compareTo?: AnalyticsRange; // only used when compareMode = 'custom'
};
