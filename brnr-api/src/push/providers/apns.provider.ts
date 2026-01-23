import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPrivateKey, createSign } from 'node:crypto';
import * as http2 from 'node:http2';
import { AppLogger } from '../../common/logger/logger.service';
import type { Env } from '../../config/env.schema';
import type { PushProvider, PushWakeMessage } from './push.types';

type CachedApnsJwt = { token: string; iatMs: number } | null;

function base64url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signJwtEs256(input: {
  teamId: string;
  keyId: string;
  iat: number;
  privateKeyPem: string;
}): string {
  const header = { alg: 'ES256', kid: input.keyId, typ: 'JWT' } as const;
  const payload = { iss: input.teamId, iat: input.iat } as const;

  const encodedHeader = base64url(JSON.stringify(header));
  const encodedPayload = base64url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const keyObj = createPrivateKey(input.privateKeyPem);
  const signer = createSign('SHA256');
  signer.update(signingInput);
  signer.end();

  const sig = signer.sign(keyObj);
  return `${signingInput}.${base64url(sig)}`;
}

function errName(err: unknown): string {
  if (err instanceof Error) return err.name;
  return 'Error';
}

@Injectable()
export class ApnsProvider implements PushProvider {
  private cached: CachedApnsJwt = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async send(msg: PushWakeMessage): Promise<void> {
    if (msg.platform !== DevicePlatform.Ios) return;

    const useSandboxRaw: unknown = this.config.get('APNS_USE_SANDBOX');
    const useSandbox = useSandboxRaw === true || useSandboxRaw === 'true';

    const origin = useSandbox
      ? 'https://api.sandbox.push.apple.com'
      : 'https://api.push.apple.com';

    const jwt = this.getProviderJwt();

    const topicRaw: unknown = this.config.get('APNS_TOPIC');
    if (typeof topicRaw !== 'string' || topicRaw.length === 0) return;

    const expiration = Math.floor(Date.now() / 1000) + msg.ttlSec;

    const payload = {
      aps: {
        alert: {
          title: msg.notification.title,
          body: msg.notification.body,
        },
      },
      ...msg.data,
    };

    const client = http2.connect(origin) as unknown as http2.ClientHttp2Session;

    await new Promise<void>((resolve) => {
      client.on('error', (err: unknown) => {
        this.logger.warn('apns_connection_error', { name: errName(err) });
        resolve();
      });

      const req = client.request({
        ':method': 'POST',
        ':path': `/3/device/${msg.token}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': topicRaw,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(expiration),
        'content-type': 'application/json',
      }) as unknown as http2.ClientHttp2Stream;

      req.setEncoding('utf8');

      let respBody = '';

      req.on('response', (headers: http2.IncomingHttpHeaders) => {
        const rawStatus: unknown = headers[':status'];
        const status =
          typeof rawStatus === 'number'
            ? rawStatus
            : Number(typeof rawStatus === 'string' ? rawStatus : 0);

        req.on('data', (chunk: string) => {
          respBody += chunk;
        });

        req.on('end', () => {
          if (status < 200 || status >= 300) {
            this.logger.warn('apns_send_failed', {
              status,
              hasBody: respBody.length > 0,
            });
          }
          client.close();
          resolve();
        });
      });

      req.on('error', (err: unknown) => {
        this.logger.warn('apns_request_error', { name: errName(err) });
        client.close();
        resolve();
      });

      req.end(JSON.stringify(payload));
    });
  }

  private getProviderJwt(): string {
    const nowMs = Date.now();
    if (this.cached && nowMs - this.cached.iatMs < 50 * 60 * 1000) {
      return this.cached.token;
    }

    const teamIdRaw: unknown = this.config.get('APNS_TEAM_ID');
    const keyIdRaw: unknown = this.config.get('APNS_KEY_ID');
    const p8Raw: unknown = this.config.get('APNS_PRIVATE_KEY_P8');

    if (typeof teamIdRaw !== 'string' || teamIdRaw.length === 0) {
      throw new Error('APNS team id missing');
    }
    if (typeof keyIdRaw !== 'string' || keyIdRaw.length === 0) {
      throw new Error('APNS key id missing');
    }
    if (typeof p8Raw !== 'string' || p8Raw.length === 0) {
      throw new Error('APNS private key missing');
    }

    const iat = Math.floor(nowMs / 1000);

    const token = signJwtEs256({
      teamId: teamIdRaw,
      keyId: keyIdRaw,
      iat,
      privateKeyPem: p8Raw,
    });

    this.cached = { token, iatMs: nowMs };
    return token;
  }
}
