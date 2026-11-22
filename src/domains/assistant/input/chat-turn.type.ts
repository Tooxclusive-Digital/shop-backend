import type { ActionCard } from '../actions/action.types';

export type ChatTurn = {
  role: 'user' | 'assistant';
  content: string;
  logId?: string | null; // only meaningful on assistant turns
  feedback?: 'good' | 'bad' | null;
  /** Changes this reply proposed, as cards (assistant turns only). */
  actions?: ActionCard[];
};
