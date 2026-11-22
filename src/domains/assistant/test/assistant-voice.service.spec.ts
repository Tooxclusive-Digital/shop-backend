/// <reference types="jest" />
import { BadRequestException } from '@nestjs/common';
import {
  AssistantVoiceService,
  MAX_VOICE_BYTES,
} from '../services/assistant-voice.service';

describe('AssistantVoiceService', () => {
  const post = jest.fn();
  // Refusals come before any read, so the database must not be touched.
  const untouchable = new Proxy(
    {},
    {
      get() {
        throw new Error('the database should not be read');
      },
    },
  );
  const service = new AssistantVoiceService(
    untouchable as never,
    {
      post,
    } as never,
  );
  const clip = Buffer.from('fake opus audio');

  beforeEach(() => post.mockReset());

  it('refuses a recording it can’t take, without calling shop-ai', async () => {
    for (const [audio, type] of [
      [clip, 'video/mp4'],
      [Buffer.alloc(0), 'audio/webm'],
      [Buffer.alloc(MAX_VOICE_BYTES + 1), 'audio/webm'],
    ] as const) {
      await expect(
        service.transcribe('company', 'store', audio, type),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('sends the clip with the store’s own words and returns the text', async () => {
    jest.spyOn(service, 'hint').mockResolvedValue({
      hint: 'Ivory Lane, Lekki showroom, Linea towel',
      currency: 'NGN',
    });
    post.mockResolvedValue({ text: 'Add 2 Linea towels to ORD-000031' });

    const out = await service.transcribe(
      'company',
      'store',
      clip,
      'audio/webm;codecs=opus',
    );

    expect(out).toEqual({ text: 'Add 2 Linea towels to ORD-000031' });
    expect(service.hint).toHaveBeenCalledWith('company', 'store');
    const [path, body] = post.mock.calls[0];
    expect(path).toBe('/assistant/transcribe');
    expect(body).toEqual({
      audio: clip.toString('base64'),
      mimeType: 'audio/webm',
      hint: 'Ivory Lane, Lekki showroom, Linea towel',
      currency: 'NGN',
    });
  });
});
