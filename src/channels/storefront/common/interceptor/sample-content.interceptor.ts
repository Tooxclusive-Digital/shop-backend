import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { from, lastValueFrom, Observable } from 'rxjs';
import {
  ENOUGH_PRODUCTS,
  SampleShopService,
  SampleSource,
} from 'src/domains/storefront-config/services/sample-shop.service';

/** Runs the endpoint, as this shop or as the sample shop. */
type Runner = { own: () => Promise<any>; sample: () => Promise<any> };

/**
 * The endpoint can be asked twice: next.handle() reads the store from the
 * request each time, so swapping the ids asks the same question of the
 * sample shop. One at a time: both runs share the request.
 */
function runner(req: any, next: CallHandler, source: SampleSource): Runner {
  const own = () => lastValueFrom(next.handle());
  return {
    own,
    sample: async () => {
      const { storeId, companyId } = req;
      req.storeId = source.storeId;
      req.companyId = source.companyId;
      try {
        const result = await own();
        return source.marked ? markSamples(result) : result;
      } catch {
        // The sample shop hasn't got it either: the shop's own answer stands.
        return undefined;
      } finally {
        req.storeId = storeId;
        req.companyId = companyId;
      }
    },
  };
}

/** Says which items are samples, so the storefront can label them. */
export function markSamples(result: any): any {
  if (Array.isArray(result)) return result.map(markSamples);
  if (!result || typeof result !== 'object') return result;
  if (Array.isArray(result.products))
    return { ...result, products: result.products.map(markSamples) };
  if (Array.isArray(result.groups))
    return { ...result, groups: result.groups.map(markSamples) };
  return { ...result, is_sample: true };
}

export function isEmptyAnswer(result: any): boolean {
  if (result === null || result === undefined) return true;
  if (Array.isArray(result)) return result.length === 0;
  if (typeof result !== 'object') return false;
  if ('products' in result) return !result.products?.length;
  if ('groups' in result) return !result.groups?.length;
  return false;
}

/**
 * Products and categories. The shop's own come first and samples fill the
 * first page, until it has enough of its own.
 */
@Injectable()
export class SampleProductsInterceptor implements NestInterceptor {
  constructor(private readonly samples: SampleShopService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    const req = context.switchToHttp().getRequest();
    const source = await this.samples.sourceFor(req);
    if (!source) return next.handle();

    const count = await this.samples.ownProducts(req.storeId);
    if (count >= ENOUGH_PRODUCTS) return next.handle();
    return from(this.fill(req, runner(req, next, source), count));
  }

  private async fill(req: any, run: Runner, count: number) {
    if (count === 0) {
      const sample = await run.sample();
      if (!isEmptyAnswer(sample)) return sample;
      // An empty answer about a sample beats this shop not knowing it.
      return run.own().catch((err) => {
        if (sample !== undefined) return sample;
        throw err;
      });
    }

    let own: any;
    let failed: unknown;
    try {
      own = await run.own();
    } catch (err) {
      failed = err;
    }

    if (Array.isArray(own)) {
      // Samples end with the first page, so later pages are the shop's own.
      if (Number(req.query?.offset) > 0) return own;
      const limit = Number(req.query?.limit) || Infinity;
      if (own.length >= limit) return own;
      const taken = new Set(own.map((item) => item?.slug));
      const sample = (await run.sample()) ?? [];
      return [...own, ...sample.filter((s: any) => !taken.has(s?.slug))].slice(
        0,
        limit,
      );
    }

    if (!failed && !isEmptyAnswer(own)) return own;
    const sample = await run.sample();
    if (!isEmptyAnswer(sample)) return sample;
    if (failed) throw failed;
    return own;
  }
}

/**
 * Services, the team and free times. All or nothing: a sample service beside
 * the shop's own would belong to no one on its team.
 */
@Injectable()
export class SampleServicesInterceptor implements NestInterceptor {
  constructor(private readonly samples: SampleShopService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    const req = context.switchToHttp().getRequest();
    const source = await this.samples.sourceFor(req);
    if (!source || (await this.samples.hasOwnServices(req.storeId)))
      return next.handle();
    return from(this.fill(runner(req, next, source)));
  }

  private async fill(run: Runner) {
    const sample = await run.sample();
    if (isEmptyAnswer(sample)) return run.own();
    if (!('team' in sample)) return sample;

    // The booking profile: the sample team, beside the shop's own address and
    // hours once it has set either. Hours list all seven days, so unset ones
    // are there but never open.
    const own = await run.own();
    if (own?.location || own?.hours?.some((day: any) => day?.open))
      return {
        ...sample,
        hours: own.hours,
        timezone: own.timezone ?? sample.timezone,
        location: own.location ?? null,
      };
    return {
      ...sample,
      location: sample.location && {
        ...sample.location,
        ...(sample.is_sample && { is_sample: true }),
      },
    };
  }
}
