import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const UNAVAILABLE = 'AI writing is not available right now. Try again shortly.';
const ASSISTANT_UNAVAILABLE =
  'The AI Assistant is not available right now. Try again shortly.';

/**
 * Calls shop-ai, SalesCenta's AI service (its own repo and Railway
 * service), over Railway's private network. The backend keeps logins,
 * plans and AI credits; shop-ai does the model calls.
 *
 * - AI_SERVICE_URL: e.g. http://shop-ai.railway.internal:8080
 * - AI_SERVICE_KEY: the shared key shop-ai checks on every request
 *
 * A 400 from shop-ai (the model failed, or a required field was missing)
 * comes back as a 400 with its message, as before the move. Anything else
 * (not configured, unreachable, a 5xx) is a 503, so the caller refunds
 * the credits and the merchant can try again.
 */
@Injectable()
export class AiServiceClient {
  private readonly logger = new Logger(AiServiceClient.name);

  constructor(private readonly config: ConfigService) {}

  async post<T>(path: string, body: unknown, fallback: string): Promise<T> {
    const base = this.config.get<string>('AI_SERVICE_URL');
    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!base || !key) {
      this.logger.error('AI_SERVICE_URL or AI_SERVICE_KEY is not set');
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    let res: Response;
    try {
      res = await fetch(new URL(path, base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': key },
        body: JSON.stringify(body),
        // The longest writing (a collection's long section) takes ~20 s.
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      this.logger.error(
        `shop-ai unreachable at ${path}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(UNAVAILABLE);
    }

    const data = (await res.json().catch(() => null)) as {
      message?: unknown;
    } | null;
    if (res.ok) return data as T;
    if (res.status === 400) {
      throw new BadRequestException(
        typeof data?.message === 'string' ? data.message : fallback,
      );
    }
    this.logger.error(`shop-ai ${path} answered ${res.status}`);
    throw new ServiceUnavailableException(UNAVAILABLE);
  }

  /**
   * Posts, then reads the answer as newline-delimited JSON events as they
   * arrive (the AI Assistant's streamed reply). Errors before the first
   * event throw as post() does; an `{ error }` event is the caller's to
   * handle.
   */
  async *stream(
    path: string,
    body: unknown,
  ): AsyncGenerator<Record<string, unknown>> {
    const base = this.config.get<string>('AI_SERVICE_URL');
    const key = this.config.get<string>('AI_SERVICE_KEY');
    if (!base || !key) {
      this.logger.error('AI_SERVICE_URL or AI_SERVICE_KEY is not set');
      throw new ServiceUnavailableException(ASSISTANT_UNAVAILABLE);
    }

    let res: Response;
    try {
      res = await fetch(new URL(path, base), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': key },
        body: JSON.stringify(body),
        // A turn can take a few model calls and tool runs.
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      this.logger.error(
        `shop-ai unreachable at ${path}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(ASSISTANT_UNAVAILABLE);
    }
    if (!res.ok || !res.body) {
      this.logger.error(`shop-ai ${path} answered ${res.status}`);
      throw new ServiceUnavailableException(ASSISTANT_UNAVAILABLE);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffered.indexOf('\n')) >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line) yield JSON.parse(line) as Record<string, unknown>;
      }
    }
    const rest = buffered.trim();
    if (rest) yield JSON.parse(rest) as Record<string, unknown>;
  }
}
