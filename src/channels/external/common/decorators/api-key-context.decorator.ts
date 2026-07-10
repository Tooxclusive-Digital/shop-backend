import {
  createParamDecorator,
  ExecutionContext,
  BadRequestException,
} from '@nestjs/common';

// companyId / storeId are attached to the request by ApiKeyGuard

export const KeyCompanyId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest();
    return req.companyId;
  },
);

export const KeyStoreId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): string => {
    const req = ctx.switchToHttp().getRequest();
    if (!req.storeId) {
      throw new BadRequestException(
        'This endpoint requires a store-scoped API key',
      );
    }
    return req.storeId;
  },
);
