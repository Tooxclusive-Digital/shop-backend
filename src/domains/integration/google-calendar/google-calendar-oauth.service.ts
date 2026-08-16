// src/domains/integration/google-calendar/google-calendar-oauth.service.ts
import { BadRequestException, Injectable } from '@nestjs/common';
import axios from 'axios';
import * as crypto from 'crypto';
import { GoogleCalendarService } from './google-calendar.service';
import {
  buildGoogleAuthUrl,
  getGoogleTokenUrl,
  GOOGLE_CALENDAR_SCOPES,
} from './google-calendar.oauth';

@Injectable()
export class GoogleCalendarOAuthService {
  constructor(private readonly googleCalendarService: GoogleCalendarService) {}

  /* ----------------------------
   * OAuth: create connect URL
   * ---------------------------- */
  async getConnectUrl(params: {
    companyId: string;
    storeId: string;
    userId: string;
    scopes?: string; // override if needed
  }) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI; // https://api.../integrations/google-calendar/callback
    const stateSecret = process.env.GOOGLE_CALENDAR_STATE_SECRET;

    if (!clientId) throw new BadRequestException('GOOGLE_CLIENT_ID missing');
    if (!redirectUri)
      throw new BadRequestException('GOOGLE_CALENDAR_REDIRECT_URI missing');
    if (!stateSecret)
      throw new BadRequestException('GOOGLE_CALENDAR_STATE_SECRET missing');

    const payload = {
      companyId: params.companyId,
      storeId: params.storeId,
      userId: params.userId,
      ts: Date.now(),
      nonce: crypto.randomBytes(12).toString('hex'),
    };

    const payloadB64 = Buffer.from(JSON.stringify(payload)).toString(
      'base64url',
    );
    const sig = crypto
      .createHmac('sha256', stateSecret)
      .update(payloadB64)
      .digest('base64url');

    const state = `${payloadB64}.${sig}`;

    return buildGoogleAuthUrl({
      clientId,
      redirectUri,
      state,
      scopes: params.scopes ?? GOOGLE_CALENDAR_SCOPES,
    });
  }

  /* ----------------------------
   * OAuth: callback exchange code
   * ---------------------------- */
  async handleCallback(params: { code: string; state: string; ip: string }) {
    const stateSecret = process.env.GOOGLE_CALENDAR_STATE_SECRET;
    if (!stateSecret)
      throw new BadRequestException('GOOGLE_CALENDAR_STATE_SECRET missing');

    const [payloadB64, sig] = params.state.split('.');
    if (!payloadB64 || !sig) throw new BadRequestException('Invalid state');

    const expectedSig = crypto
      .createHmac('sha256', stateSecret)
      .update(payloadB64)
      .digest('base64url');

    if (sig !== expectedSig)
      throw new BadRequestException('State signature mismatch');

    const payload = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as {
      companyId: string;
      storeId: string;
      userId: string;
      ts: number;
      nonce: string;
    };

    const maxAgeMs = 10 * 60 * 1000; // 10 minutes
    if (Date.now() - payload.ts > maxAgeMs) {
      throw new BadRequestException('State expired');
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI;

    if (!clientId) throw new BadRequestException('GOOGLE_CLIENT_ID missing');
    if (!clientSecret)
      throw new BadRequestException('GOOGLE_CLIENT_SECRET missing');
    if (!redirectUri)
      throw new BadRequestException('GOOGLE_CALENDAR_REDIRECT_URI missing');

    const tokenRes = await axios.post(getGoogleTokenUrl(), null, {
      params: {
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code: params.code,
      },
    });

    const {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
    } = tokenRes.data ?? {};

    if (!refreshToken) {
      throw new BadRequestException(
        'No refresh_token returned. Ensure access_type=offline and prompt=consent.',
      );
    }

    const accessTokenExpiresAt = expiresIn
      ? new Date(Date.now() + Number(expiresIn) * 1000)
      : undefined;

    const systemUser = {
      id: payload.userId,
      companyId: payload.companyId,
    } as any;

    const googleAccountEmail = await this.getAccountEmail(accessToken);

    const connection = await this.googleCalendarService.upsertForStore(
      payload.companyId,
      payload.storeId,
      {
        refreshToken,
        accessToken,
        accessTokenExpiresAt,
        googleAccountEmail,
        isActive: true,
      },
      systemUser,
      params.ip,
    );

    return { connection, storeId: payload.storeId };
  }

  /* ----------------------------
   * Which Google account was connected — shown in the UI, same role as
   * Zoho's listOrganizations() step (identifies *what* got connected).
   * ---------------------------- */
  async getAccountEmail(accessToken: string): Promise<string | null> {
    try {
      const res = await axios.get(
        'https://www.googleapis.com/oauth2/v2/userinfo',
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      return res.data?.email ?? null;
    } catch {
      // Non-fatal — the connection still works without a display email,
      // it just won't be shown on the settings panel.
      return null;
    }
  }
}
