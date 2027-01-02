import { unanswered } from '../unanswered';

const said = (
  id: string,
  author: 'customer' | 'agent' | 'staff' | 'system',
  agentLogId: string | null = null,
) => ({
  id,
  author,
  body: 'hello',
  direction:
    author === 'customer' ? 'in' : author === 'system' ? 'event' : 'out',
  agentLogId,
  attachments: null,
});
const ids = (...messages: ReturnType<typeof said>[]) =>
  unanswered(messages).map((m) => m.id);

describe('unanswered', () => {
  it('is everything, before anyone has replied', () => {
    expect(ids(said('a', 'customer'), said('b', 'customer'))).toEqual([
      'a',
      'b',
    ]);
  });

  it("is what the agent hadn't read when it replied", () => {
    expect(
      ids(
        said('a', 'customer', 'turn1'),
        said('b', 'customer'),
        said('c', 'agent', 'turn1'),
        said('d', 'customer'),
      ),
    ).toEqual(['b', 'd']);
  });

  it('is nothing once the agent has answered that too', () => {
    expect(
      ids(
        said('a', 'customer', 'turn1'),
        said('b', 'customer', 'turn2'),
        said('c', 'agent', 'turn1'),
        said('d', 'agent', 'turn2'),
      ),
    ).toEqual([]);
  });

  it('is nothing before a reply from the team', () => {
    expect(
      ids(
        said('a', 'customer', 'turn1'),
        said('b', 'customer'),
        said('c', 'agent', 'turn1'),
        said('d', 'staff'),
      ),
    ).toEqual([]);
  });

  it('is nothing before the agent passed the chat on', () => {
    expect(ids(said('a', 'customer'), said('b', 'agent'))).toEqual([]);
  });

  it("is nothing before a reply whose messages aren't marked", () => {
    // Every reply from before they were.
    expect(
      ids(
        said('a', 'customer'),
        said('b', 'agent', 'turn1'),
        said('c', 'customer'),
      ),
    ).toEqual(['c']);
  });

  it("isn't changed by an event", () => {
    expect(ids(said('a', 'customer'), said('b', 'system'))).toEqual(['a']);
  });

  it('leaves out a message the customer took back', () => {
    expect(
      unanswered([
        {
          ...said('a', 'customer'),
          body: '',
          attachments: [{ kind: 'unsent' }],
        },
      ]),
    ).toEqual([]);
  });
});
