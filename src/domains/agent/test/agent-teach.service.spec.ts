/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import {
  AgentTeachService,
  groupQuestions,
  questionKey,
  withAnswer,
} from '../services/agent-teach.service';
import { AGENT_KNOWLEDGE_MAX } from '../input/agent-settings.type';

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);

describe('questionKey', () => {
  it('treats case, spacing and end marks as the same question', () => {
    expect(questionKey('Do you  assemble?')).toBe(
      questionKey('do you assemble'),
    );
    expect(questionKey('  Pay on delivery?!  ')).toBe('pay on delivery');
  });
});

describe('groupQuestions', () => {
  it('groups the same question, most asked first, newest wording kept', () => {
    const groups = groupQuestions([
      {
        id: 'a',
        customerMessage: 'Do you assemble?',
        agentReply: 'Someone will reply.',
        handoverKind: 'cant_answer',
        rating: null,
        createdAt: at(1),
      },
      {
        id: 'b',
        customerMessage: 'Is it solid wood',
        agentReply: 'Yes, solid oak.',
        handoverKind: null,
        rating: 'bad',
        createdAt: at(2),
      },
      {
        id: 'c',
        customerMessage: 'do you assemble',
        agentReply: 'Someone will reply.',
        handoverKind: 'cant_answer',
        rating: null,
        createdAt: at(3),
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      question: 'Do you assemble?',
      asked: 2,
      why: 'cant_answer',
      reply: null,
      logIds: ['a', 'c'],
    });
    // A reply rated bad shows that reply.
    expect(groups[1]).toMatchObject({
      question: 'Is it solid wood',
      why: 'bad_reply',
      reply: 'Yes, solid oak.',
    });
  });

  it('counts a question passed on even once as one it could not answer', () => {
    const [group] = groupQuestions([
      {
        id: 'a',
        customerMessage: 'Last price?',
        agentReply: 'The price is ₦450,000.',
        handoverKind: null,
        rating: 'bad',
        createdAt: at(1),
      },
      {
        id: 'b',
        customerMessage: 'last price',
        agentReply: 'Someone will reply.',
        handoverKind: 'cant_answer',
        rating: null,
        createdAt: at(2),
      },
    ]);
    expect(group.why).toBe('cant_answer');
  });
});

describe('withAnswer', () => {
  it('adds the question and answer a blank line after what was there', () => {
    expect(withAnswer('Returns in 7 days.\n', 'Do you assemble?', 'Yes.')).toBe(
      'Returns in 7 days.\n\nDo you assemble?\nYes.',
    );
    expect(withAnswer('  ', 'Do you assemble?', 'Yes.')).toBe(
      'Do you assemble?\nYes.',
    );
  });
});

describe('AgentTeachService.teach', () => {
  // A drizzle query: every builder method returns itself; awaiting it
  // gives its result.
  function query(result: unknown) {
    const q: any = {};
    for (const m of ['from', 'where', 'limit', 'for', 'set', 'returning']) {
      q[m] = jest.fn(() => q);
    }
    q.then = (ok: any, fail: any) => Promise.resolve(result).then(ok, fail);
    return q;
  }

  function setup(knowledge: string | null) {
    const sets: any[] = [];
    const tx = {
      select: jest.fn(() =>
        query(knowledge === null ? [] : [{ name: 'Temi', knowledge }]),
      ),
      update: jest.fn(() => {
        const q = query([{ id: 'x', updatedAt: new Date() }]);
        q.set = jest.fn((v: unknown) => {
          sets.push(v);
          return q;
        });
        return q;
      }),
    };
    const db = { transaction: jest.fn((fn: any) => fn(tx)) };
    return { service: new AgentTeachService(db as any), sets };
  }

  it('adds the answer and resolves the turns', async () => {
    const { service, sets } = setup('Returns in 7 days.');
    const out = await service.teach('c1', 's1', 'u1', {
      logIds: ['a', 'c'],
      question: ' Do you   assemble? ',
      answer: ' Yes, free in Lagos. ',
    });
    expect(out.knowledge).toBe(
      'Returns in 7 days.\n\nDo you assemble?\nYes, free in Lagos.',
    );
    expect(sets[0]).toMatchObject({ knowledge: out.knowledge });
    expect(sets[1]).toMatchObject({ resolvedBy: 'u1' });
  });

  it('refuses when what it should know would be too long', async () => {
    const { service, sets } = setup('x'.repeat(AGENT_KNOWLEDGE_MAX - 5));
    await expect(
      service.teach('c1', 's1', 'u1', {
        logIds: ['a'],
        question: 'Do you assemble?',
        answer: 'Yes.',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(sets).toHaveLength(0);
  });

  it('asks for setup first', async () => {
    const { service } = setup(null);
    await expect(
      service.teach('c1', 's1', 'u1', {
        logIds: ['a'],
        question: 'Q',
        answer: 'A',
      }),
    ).rejects.toThrow('Set up your assistant first.');
  });
});
