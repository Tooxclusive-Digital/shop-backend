export type OnboardingDripPayload = {
  email: string;
  firstName: string;
  step: 'welcome' | 'getting-started' | 'tips-support';
};
