import { Injectable } from '@nestjs/common';
import axios, { type AxiosRequestConfig } from 'axios';
import { GRAPH, metaApp } from './instagram.config';

/**
 * Why Meta refused, in the ways we act on:
 * - token: it no longer accepts the access token, so the account has to be
 *   connected again;
 * - retry: its own trouble, the network's, or too many calls: worth
 *   another go;
 * - the rest are final for this message, each with its own words for the
 *   team (instagram-sender.service.ts).
 */
export type GraphErrorKind =
  | 'token'
  | 'retry'
  | 'window'
  | 'access_off'
  | 'other_app'
  | 'unavailable'
  | 'refused';

export class InstagramGraphError extends Error {
  constructor(
    readonly kind: GraphErrorKind,
    readonly code: number | null,
    readonly subcode: number | null,
    message: string,
  ) {
    super(message);
  }
}

const RETRY_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);

export function graphErrorKind(
  status: number | undefined,
  code: number | null,
  subcode: number | null,
): GraphErrorKind {
  if (code === 190) return 'token';
  if (subcode === 2534041) return 'access_off';
  if (subcode === 2534022 || subcode === 2018278) return 'window';
  if (subcode === 2534037 || subcode === 2018300) return 'other_app';
  if (code === 551 || subcode === 1545041 || subcode === 2534014) {
    return 'unavailable';
  }
  if (code !== null && RETRY_CODES.has(code)) return 'retry';
  // No answer at all, or one from in front of the API.
  if (status === undefined || status >= 500 || status === 429) return 'retry';
  return 'refused';
}

export type InstagramAccount = { id: string; username: string | null };

/**
 * Meta's Graph API, the few calls Instagram DMs need. The token goes in a
 * header, and an error carries only Meta's code and words, so neither the
 * token nor the app secret can reach a log.
 */
@Injectable()
export class InstagramGraph {
  /** Swaps the code from Meta's sign-in for an access token. */
  async exchangeCode(
    code: string,
  ): Promise<{ token: string; expiresAt: Date | null }> {
    const app = metaApp();
    const data = await this.call<{
      access_token?: string;
      expires_in?: number;
    }>({
      method: 'GET',
      url: '/oauth/access_token',
      params: {
        client_id: app.id,
        client_secret: app.secret,
        redirect_uri: app.redirectUri,
        code,
      },
    });
    if (!data?.access_token) {
      throw new InstagramGraphError('refused', null, null, 'No access token');
    }
    return {
      token: data.access_token,
      expiresAt: data.expires_in
        ? new Date(Date.now() + data.expires_in * 1000)
        : null,
    };
  }

  /** The merchant's business portfolio. */
  async businessId(token: string): Promise<string | null> {
    const data = await this.call<{ client_business_id?: string }>(
      { method: 'GET', url: '/me', params: { fields: 'client_business_id' } },
      token,
    );
    return data?.client_business_id ?? null;
  }

  /** The Instagram accounts the merchant shared with us. */
  async accounts(token: string): Promise<InstagramAccount[]> {
    const data = await this.call<{
      data?: Array<{ id?: string; username?: string }>;
    }>(
      {
        method: 'GET',
        url: '/me/assigned_instagram_accounts',
        params: { fields: 'id,username', limit: 50 },
      },
      token,
    );
    return (data?.data ?? [])
      .filter((a): a is { id: string; username?: string } => !!a.id)
      .map((a) => ({ id: String(a.id), username: a.username ?? null }));
  }

  async account(token: string, accountId: string) {
    return this.call<{
      username?: string;
      name?: string;
      profile_picture_url?: string;
    }>(
      {
        method: 'GET',
        url: `/${accountId}`,
        params: { fields: 'username,name,profile_picture_url' },
      },
      token,
    );
  }

  /** Asks Meta to send us the account's DMs. */
  async subscribe(token: string, accountId: string) {
    await this.call(
      {
        method: 'POST',
        url: `/${accountId}/subscribed_apps`,
        params: { subscribed_fields: 'messages' },
      },
      token,
    );
  }

  async unsubscribe(token: string, accountId: string) {
    await this.call(
      { method: 'DELETE', url: `/${accountId}/subscribed_apps` },
      token,
    );
  }

  /** Who a customer is. Meta doesn't always say. */
  async customer(token: string, contactId: string) {
    return this.call<{ name?: string; username?: string }>(
      {
        method: 'GET',
        url: `/${contactId}`,
        params: { fields: 'name,username' },
      },
      token,
    );
  }

  /** Sends text to a customer. Returns Meta's id for the message. */
  async sendText(
    token: string,
    accountId: string,
    contactId: string,
    text: string,
  ): Promise<string | null> {
    const data = await this.call<{ message_id?: string }>(
      {
        method: 'POST',
        url: `/${accountId}/messages`,
        data: { recipient: { id: contactId }, message: { text } },
      },
      token,
    );
    return data?.message_id ?? null;
  }

  private async call<T>(
    request: AxiosRequestConfig,
    token?: string,
  ): Promise<T> {
    try {
      const res = await axios.request<T>({
        baseURL: GRAPH,
        timeout: 15_000,
        ...request,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return res.data;
    } catch (err) {
      const response = axios.isAxiosError(err) ? err.response : undefined;
      const error = (
        response?.data as
          | {
              error?: {
                code?: number;
                error_subcode?: number;
                message?: string;
              };
            }
          | undefined
      )?.error;
      const code = error?.code ?? null;
      const subcode = error?.error_subcode ?? null;
      // A new error, never the axios one: that holds the request, and with
      // it the token.
      throw new InstagramGraphError(
        graphErrorKind(response?.status, code, subcode),
        code,
        subcode,
        error?.message ??
          (response ? `HTTP ${response.status}` : 'No answer from Meta'),
      );
    }
  }
}
