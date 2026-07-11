import { SetMetadata } from '@nestjs/common';
import { ApiScope } from '../api-scopes';

// Read by ApiKeyGuard via reflector key 'apiScopes'
export const ApiScopes = (...scopes: ApiScope[]) =>
  SetMetadata('apiScopes', scopes);
