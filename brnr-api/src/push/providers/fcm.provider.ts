import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPrivateKey, createSign } from 'node:crypto';
import { AppLogger } from '../../common/logger/logger.service';
import type { Env } from '../../config/env.schema';
import type { PushProvider, PushWakeMessage } from './push.types';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

type CachedToken = { token: string; expMs: number } | null;

type FetchResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
};

async function safeFetch(
  input: string,
  init: RequestInit,
): Promise<FetchResponse> {
  const resUnknown: unknown = (await fetch(input, init)) as unknown;
  return resUnknown as FetchResponse;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function base64url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signJwtRs256(input: {
  issuer: string;
  subject: string;
  audience: string;
  iat: number;
  exp: number;
  scope: string;
  privateKeyPem: string;
}): string {
  const header = { alg: 'RS256', typ: 'JWT' } as const;
  const payload = {
    iss: input.issuer,
    sub: input.subject,
    aud: input.audience,
    iat: input.iat,
    exp: input.exp,
    scope: input.scope,
  } as const;

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const keyObj = createPrivateKey(input.privateKeyPem);
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();

  const sig = signer.sign(keyObj);
  return `${signingInput}.${base64url(sig)}`;
}

@Injectable()
export class FcmProvider implements PushProvider {
  private cached: CachedToken = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async send(msg: PushWakeMessage): Promise<void> {
    if (msg.platform !== DevicePlatform.Android) return;

    const projectIdRaw: unknown = this.config.get('FCM_PROJECT_ID');
    if (typeof projectIdRaw !== 'string' || projectIdRaw.length === 0) return;

    const url = `https://fcm.googleapis.com/v1/projects/${projectIdRaw}/messages:send`;

    const accessToken = await this.getAccessToken();

    const body = {
      message: {
        token: msg.token,
        notification: {
          title: msg.notification.title,
          body: msg.notification.body,
        },
        data: msg.data,
        android: {
          ttl: `${msg.ttlSec}s`,
          priority: 'HIGH',
        },
      },
    };

    const res = await safeFetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (res.ok) return;

    const text = await res.text().catch(() => '');
    this.logger.warn('fcm_send_failed', {
      status: res.status,
      statusText: res.statusText,
      hasBody: Boolean(text),
    });
  }

  private async getAccessToken(): Promise<string> {
    const now = Date.now();
    if (this.cached && this.cached.expMs - now > 60_000) {
      return this.cached.token;
    }

    const clientEmailRaw: unknown = this.config.get('FCM_CLIENT_EMAIL');
    const privateKeyPemRaw: unknown = this.config.get('FCM_PRIVATE_KEY');

    if (typeof clientEmailRaw !== 'string' || clientEmailRaw.length === 0) {
      throw new Error('FCM client email missing');
    }
    if (typeof privateKeyPemRaw !== 'string' || privateKeyPemRaw.length === 0) {
      throw new Error('FCM private key missing');
    }

    const iat = Math.floor(now / 1000);
    const exp = iat + 55 * 60;

    const assertion = signJwtRs256({
      issuer: clientEmailRaw,
      subject: clientEmailRaw,
      audience: GOOGLE_OAUTH_TOKEN_URL,
      iat,
      exp,
      scope: FCM_SCOPE,
      privateKeyPem: privateKeyPemRaw,
    });

    const form = new URLSearchParams();
    form.set('grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    form.set('assertion', assertion);

    const res = await safeFetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.error('fcm_oauth_token_fetch_failed', undefined, {
        status: res.status,
        statusText: res.statusText,
        hasBody: Boolean(text),
      });
      throw new Error('FCM OAuth2 token fetch failed');
    }

    const jsonUnknown: unknown = await res.json();
    if (!isObject(jsonUnknown))
      throw new Error('FCM OAuth2 token response invalid');

    const access_token: unknown = jsonUnknown.access_token;
    const expires_in: unknown = jsonUnknown.expires_in;

    if (typeof access_token !== 'string' || typeof expires_in !== 'number') {
      throw new Error('FCM OAuth2 token response missing fields');
    }

    const expMs = now + Math.max(0, expires_in) * 1000;
    this.cached = { token: access_token, expMs };
    return access_token;
  }
}
