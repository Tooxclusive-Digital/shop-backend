import axios from 'axios';
import {
  graphErrorKind,
  InstagramGraph,
  InstagramGraphError,
} from '../instagram-graph';

describe("Meta's refusals", () => {
  it('only a refused token means connecting again', () => {
    expect(graphErrorKind(400, 190, 460)).toBe('token');
    // Messages switched off in the Instagram app has a code 200, which
    // reads like a permission problem but isn't the token's.
    expect(graphErrorKind(403, 200, 2534041)).toBe('access_off');
    expect(graphErrorKind(403, 10, null)).toBe('refused');
  });

  it("tries again after Meta's own trouble, the network's, or too many calls", () => {
    expect(graphErrorKind(undefined, null, null)).toBe('retry');
    expect(graphErrorKind(502, null, null)).toBe('retry');
    expect(graphErrorKind(500, 2, null)).toBe('retry');
    expect(graphErrorKind(400, 4, null)).toBe('retry');
    expect(graphErrorKind(400, 613, 2534040)).toBe('retry');
    expect(graphErrorKind(429, null, null)).toBe('retry');
  });

  it('knows the ones that are final for a message', () => {
    expect(graphErrorKind(400, 10, 2534022)).toBe('window');
    expect(graphErrorKind(400, 10, 2018278)).toBe('window');
    expect(graphErrorKind(400, 100, 2534037)).toBe('other_app');
    expect(graphErrorKind(400, 551, null)).toBe('unavailable');
    expect(graphErrorKind(400, 100, 2534014)).toBe('unavailable');
    expect(graphErrorKind(400, 100, null)).toBe('refused');
  });
});

describe('InstagramGraph', () => {
  const graph = new InstagramGraph();
  afterEach(() => jest.restoreAllMocks());

  it('sends text as the account, with the token in a header only', async () => {
    const request = jest
      .spyOn(axios, 'request')
      .mockResolvedValue({ data: { message_id: 'mid1' } });
    expect(await graph.sendText('tok', '1784', '77', 'Hi')).toBe('mid1');
    const sent = request.mock.calls[0][0];
    expect(sent).toMatchObject({
      method: 'POST',
      url: '/1784/messages',
      data: { recipient: { id: '77' }, message: { text: 'Hi' } },
      headers: { Authorization: 'Bearer tok' },
    });
    expect(JSON.stringify([sent.url, sent.params, sent.data])).not.toContain(
      'tok',
    );
  });

  it('throws an error that carries neither the token nor the request', async () => {
    jest.spyOn(axios, 'request').mockRejectedValue(
      Object.assign(new Error('Request failed'), {
        isAxiosError: true,
        config: { headers: { Authorization: 'Bearer secret-token' } },
        response: {
          status: 400,
          data: {
            error: { code: 190, error_subcode: 460, message: 'Expired' },
          },
        },
      }),
    );
    const error = await graph
      .sendText('secret-token', '1784', '77', 'Hi')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InstagramGraphError);
    expect(error).toMatchObject({
      kind: 'token',
      code: 190,
      message: 'Expired',
    });
    expect(JSON.stringify(error)).not.toContain('secret-token');
  });
});
