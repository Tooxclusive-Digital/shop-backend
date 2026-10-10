export type OnboardingDripPayload = {
  email: string;
  firstName: string;
  /** 'tips-support' is no longer scheduled; jobs queued before it was
   * merged into 'getting-started' still carry it and are dropped. */
  step: 'welcome' | 'getting-started' | 'tips-support';
};
