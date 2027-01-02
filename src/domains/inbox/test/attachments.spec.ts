import { messageForAgent, messageText, shownAttachments } from '../attachments';

describe('chat attachments', () => {
  it('reads as what was written, or what was sent when nothing was', () => {
    expect(messageText({ body: ' hi ' })).toBe('hi');
    expect(messageText({ body: 'hi', attachments: [{ kind: 'image' }] })).toBe(
      'hi',
    );
    expect(messageText({ body: '', attachments: [{ kind: 'audio' }] })).toBe(
      'Voice note',
    );
    expect(
      messageText({
        body: '',
        attachments: [{ kind: 'image' }, { kind: 'image' }, { kind: 'file' }],
      }),
    ).toBe('2 photos, File');
    expect(messageText({ body: '' })).toBe('');
  });

  it("tells the agent what came with a message, since it can't see it", () => {
    expect(
      messageForAgent({
        body: 'how much is this?',
        attachments: [{ kind: 'image' }],
      }),
    ).toBe('[Photo] how much is this?');
    expect(
      messageForAgent({ body: '', attachments: [{ kind: 'story_reply' }] }),
    ).toBe('[Replied to your story]');
    expect(messageForAgent({ body: 'hi', attachments: null })).toBe('hi');
  });

  it("never shows the channel's own link", () => {
    const shown = shownAttachments([
      { kind: 'image', sourceUrl: 'https://scontent.cdninstagram.com/x' },
      { kind: 'image', url: 'https://cdn.example.com/a.jpg', key: 'k' },
      { kind: 'video', failed: true },
    ]);
    expect(JSON.stringify(shown)).not.toContain('cdninstagram');
    expect(shown.map((a) => a.pending)).toEqual([true, false, false]);
  });
});
