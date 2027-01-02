import axios from 'axios';
import {
  InstagramMediaService,
  isInstagramPage,
  isMetaMedia,
} from '../instagram-media.service';

const PHOTO = 'https://scontent.cdninstagram.com/v/photo.jpg?sig=1';

function setup(attachments: object[] | null, kept = true) {
  const aws = {
    uploadPublicObject: jest.fn(async ({ key }: { key: string }) => ({
      key,
      url: `https://cdn.example.com/${key}`,
    })),
    deleteKeys: jest.fn(async () => 1),
  };
  const conversations = {
    getMessage: jest.fn(async () => ({
      id: 'm1',
      companyId: 'c1',
      conversationId: 'conv1',
      attachments,
    })),
    setAttachments: jest.fn(async (_id: string, _list: object[]) => kept),
  };
  const service = new InstagramMediaService(
    aws as never,
    conversations as never,
  );
  const saved = () => conversations.setAttachments.mock.calls[0][1];
  return { service, aws, conversations, saved };
}

const answers = (type: string) =>
  jest.spyOn(axios, 'get').mockResolvedValue({
    data: new ArrayBuffer(8),
    headers: { 'content-type': type },
  });

describe("customers' files", () => {
  afterEach(() => jest.restoreAllMocks());

  it("fetches only from Meta's own servers", () => {
    expect(isMetaMedia(PHOTO)).toBe(true);
    expect(isMetaMedia('https://lookaside.fbsbx.com/ig_messaging_cdn/')).toBe(
      true,
    );
    for (const url of [
      'http://scontent.cdninstagram.com/x',
      'https://evilcdninstagram.com/x',
      'https://cdninstagram.com.evil.example/x',
      'https://169.254.169.254/latest/meta-data',
      'not a link',
    ]) {
      expect(isMetaMedia(url)).toBe(false);
    }
    expect(isInstagramPage('https://www.instagram.com/p/abc')).toBe(true);
    expect(isInstagramPage('https://instagram.com.evil.example/p')).toBe(false);
  });

  it("copies a photo into the company's folder and drops Meta's link", async () => {
    answers('image/jpeg');
    const { service, aws, saved } = setup([
      { kind: 'image', sourceUrl: PHOTO },
    ]);
    await service.copyFor('m1', false);
    expect(aws.uploadPublicObject).toHaveBeenCalledWith(
      expect.objectContaining({
        key: expect.stringMatching(
          /^companies\/c1\/chats\/conv1\/[0-9a-f-]+\.jpg$/,
        ),
        contentType: 'image/jpeg',
      }),
    );
    expect(saved()).toEqual([
      {
        kind: 'image',
        key: expect.any(String),
        url: expect.stringContaining('https://cdn.example.com/companies/c1/'),
        contentType: 'image/jpeg',
      },
    ]);
  });

  it("doesn't keep a file a browser would run, and doesn't try it again", async () => {
    answers('text/html; charset=utf-8');
    const { service, aws, saved } = setup([{ kind: 'file', sourceUrl: PHOTO }]);
    await service.copyFor('m1', false);
    expect(aws.uploadPublicObject).not.toHaveBeenCalled();
    expect(saved()).toEqual([{ kind: 'file', failed: true }]);
  });

  it('never opens a link that is not on Meta', async () => {
    const get = answers('image/jpeg');
    const { service, saved } = setup([
      { kind: 'share', sourceUrl: 'https://evil.example/x' },
      { kind: 'share', sourceUrl: 'https://www.instagram.com/p/abc' },
    ]);
    await service.copyFor('m1', false);
    expect(get).not.toHaveBeenCalled();
    expect(saved()).toEqual([
      { kind: 'share', failed: true },
      { kind: 'share', url: 'https://www.instagram.com/p/abc' },
    ]);
  });

  it('tries again when Meta is down, then says it is gone', async () => {
    jest.spyOn(axios, 'get').mockRejectedValue(new Error('socket hang up'));
    const first = setup([{ kind: 'image', sourceUrl: PHOTO }]);
    await expect(first.service.copyFor('m1', false)).rejects.toThrow();
    expect(first.saved()).toEqual([{ kind: 'image', sourceUrl: PHOTO }]);

    const last = setup([{ kind: 'image', sourceUrl: PHOTO }]);
    await last.service.copyFor('m1', true);
    expect(last.saved()).toEqual([{ kind: 'image', failed: true }]);
  });

  it('deletes the copy of a message taken back meanwhile', async () => {
    answers('image/jpeg');
    const { service, aws } = setup(
      [{ kind: 'image', sourceUrl: PHOTO }],
      false,
    );
    await service.copyFor('m1', false);
    expect(aws.deleteKeys).toHaveBeenCalledWith([expect.any(String)]);
  });
});
