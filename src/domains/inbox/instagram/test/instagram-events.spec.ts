import { createHmac } from 'node:crypto';
import { batchesOf, readMessage, signedByMeta } from '../instagram-events';

const SECRET = 'app-secret';
const sign = (body: Buffer, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe("Meta's signature", () => {
  const body = Buffer.from('{"object":"instagram","entry":[]}');

  it('passes only for the exact bytes, signed with our secret', () => {
    expect(signedByMeta(body, sign(body), SECRET)).toBe(true);
    expect(signedByMeta(body, sign(body, 'someone-else'), SECRET)).toBe(false);
    expect(
      signedByMeta(Buffer.from(`${body.toString()} `), sign(body), SECRET),
    ).toBe(false);
  });

  it('refuses a missing or malformed one, and a server with no secret', () => {
    for (const bad of [undefined, '', 'sha256=', 'sha256=zz', 'sha1=abc']) {
      expect(signedByMeta(body, bad, SECRET)).toBe(false);
    }
    expect(signedByMeta(body, sign(body, ''), '')).toBe(false);
  });
});

describe('a webhook call', () => {
  const event = {
    sender: { id: '77' },
    recipient: { id: '1784' },
    timestamp: 1_798_884_000_000,
    message: { mid: 'm1', text: 'hi' },
  };

  it('is read by account, in either of the shapes Meta uses', () => {
    expect(
      batchesOf({
        object: 'instagram',
        entry: [{ id: '1784', messaging: [event] }],
      }),
    ).toEqual([{ accountId: '1784', events: [event] }]);
    expect(
      batchesOf({
        object: 'instagram',
        entry: [
          {
            id: '1784',
            changes: [
              { field: 'messages', value: event },
              { field: 'comments', value: {} },
            ],
          },
        ],
      }),
    ).toEqual([{ accountId: '1784', events: [event] }]);
  });

  it('leaves out read receipts, other products and nonsense', () => {
    for (const payload of [
      null,
      {},
      { object: 'page', entry: [{ id: '1', messaging: [event] }] },
      { object: 'instagram' },
      {
        object: 'instagram',
        entry: [{ id: '1784', messaging: [{ read: {} }] }],
      },
    ]) {
      expect(batchesOf(payload)).toEqual([]);
    }
  });
});

describe('reading a message', () => {
  it('takes the text and the files', () => {
    expect(
      readMessage({
        mid: 'm1',
        text: ' how much? ',
        attachments: [{ type: 'image', payload: { url: 'https://x/1.jpg' } }],
      }),
    ).toEqual({
      text: 'how much?',
      attachments: [{ kind: 'image', sourceUrl: 'https://x/1.jpg' }],
    });
  });

  it('knows a story reply, a story mention and a shared reel', () => {
    expect(
      readMessage({
        mid: 'm1',
        text: 'is this in stock?',
        reply_to: { story: { id: 's1', url: 'https://x/story.jpg' } },
      }).attachments,
    ).toEqual([{ kind: 'story_reply', sourceUrl: 'https://x/story.jpg' }]);
    expect(
      readMessage({
        mid: 'm2',
        attachments: [
          { type: 'story_mention', payload: { url: 'https://x/2' } },
          { type: 'ig_reel', payload: { url: 'https://x/3' } },
        ],
      }).attachments.map((a) => a.kind),
    ).toEqual(['story_mention', 'share']);
  });

  it('says so when Instagram passes nothing on', () => {
    expect(
      readMessage({ mid: 'm1', attachments: [{ type: 'ephemeral' }] }),
    ).toEqual({ text: '', attachments: [{ kind: 'view_once' }] });
    expect(readMessage({ mid: 'm1', is_unsupported: true })).toEqual({
      text: '',
      attachments: [{ kind: 'unsupported' }],
    });
    expect(readMessage({ mid: 'm1' })).toEqual({ text: '', attachments: [] });
  });
});
