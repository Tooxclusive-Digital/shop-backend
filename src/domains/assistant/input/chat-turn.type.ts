export type ChatTurn = {
  role: 'user' | 'assistant';
  content: string;
  logId?: string | null; // only meaningful on assistant turns
  feedback?: 'good' | 'bad' | null;
};
