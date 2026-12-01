/**
 * CentaHR, the product, as SalesCenta knows it: its client ID and secret,
 * and the addresses an owner's Allow may send them back to. Set on both
 * sides (phase-2-api.md):
 * - CENTAHR_CLIENT_ID: `centahr` unless set;
 * - CENTAHR_CLIENT_SECRET: matches SALESCENTA_CLIENT_SECRET in CentaHR;
 * - CENTAHR_REDIRECT_URIS: comma-separated, each matched exactly.
 * With no secret set, CentaHR can't connect at all.
 */
export type CentahrClient = {
  clientId: string;
  clientSecret: string | null;
  redirectUris: string[];
  name: string;
};

export const CENTAHR_CLIENT_NAME = 'CentaHR';

export function centahrClient(
  env: NodeJS.ProcessEnv = process.env,
): CentahrClient {
  return {
    clientId: env.CENTAHR_CLIENT_ID?.trim() || 'centahr',
    clientSecret: env.CENTAHR_CLIENT_SECRET?.trim() || null,
    redirectUris: (env.CENTAHR_REDIRECT_URIS ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean),
    name: CENTAHR_CLIENT_NAME,
  };
}
