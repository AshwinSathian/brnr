import { CHAT_ID_REGEX } from '@brnr/contracts';
import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';

const APP_STORE_URL = 'https://apps.apple.com/app/brnr/id000000000';
const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.ashwinsathian.brnr';
// TODO: move to WEB_BASE_URL env var when multi-env support is needed
const WEB_BASE_URL = 'https://brnr.ashwinsathian.com';

@Controller('c')
export class ShareLinkController {
  @Get(':chatId')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  getShareLink(@Param('chatId') chatId: string, @Res() res: Response): void {
    if (!CHAT_ID_REGEX.test(chatId)) {
      throw new BadRequestException('Invalid chat ID');
    }

    const deepLink = `brnr://chat/${chatId}`;
    const webUrl = `${WEB_BASE_URL}/?c=${chatId}`;
    const shareUrl = `${WEB_BASE_URL}/c/${chatId}`;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Join me on BRNR</title>
  <!-- Open Graph -->
  <meta property="og:title" content="Join me on BRNR" />
  <meta property="og:description" content="Encrypted conversation — no account needed. Expires automatically." />
  <meta property="og:url" content="${shareUrl}" />
  <meta property="og:type" content="website" />
  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="Join me on BRNR" />
  <meta name="twitter:description" content="Encrypted conversation — no account needed." />
  <!-- Apple App Site Association / App Links meta -->
  <meta property="al:ios:url" content="${deepLink}" />
  <meta property="al:ios:app_store_id" content="000000000" />
  <meta property="al:ios:app_name" content="BRNR" />
  <meta property="al:android:url" content="${deepLink}" />
  <meta property="al:android:package" content="com.ashwinsathian.brnr" />
  <meta property="al:android:app_name" content="BRNR" />
  <style>
    body { font-family: -apple-system, sans-serif; background: #0d0d0f; color: #e8e0f7;
           display: flex; flex-direction: column; align-items: center;
           justify-content: center; min-height: 100vh; margin: 0; text-align: center; padding: 20px; }
    h1 { font-size: 2rem; margin-bottom: 0.5rem; }
    p  { color: #9c8fc0; margin-bottom: 2rem; }
    a  { display: inline-block; background: #7c3aed; color: #fff; padding: 12px 24px;
         border-radius: 10px; text-decoration: none; font-size: 1rem; margin: 6px; }
    a.secondary { background: #333; }
    .stores { font-size: 0.85rem; color: #6b5c8a; margin-top: 2rem; }
    .stores a { background: transparent; color: #9c8fc0; font-size: 0.85rem; text-decoration: underline; padding: 4px; }
  </style>
</head>
<body>
  <h1>BRNR</h1>
  <p>Opening encrypted chat…</p>
  <a href="${deepLink}" id="open">Open in BRNR</a>
  <a href="${webUrl}" class="secondary">Open in browser</a>
  <div class="stores">
    Don't have BRNR? <a href="${APP_STORE_URL}">App Store</a> · <a href="${PLAY_STORE_URL}">Google Play</a>
  </div>
  <script>
    // Auto-redirect; fall through to manual button on failure
    window.location.replace(${JSON.stringify(deepLink)});
    setTimeout(function() {
      document.getElementById('open').textContent = 'Open in BRNR (tap if not redirected)';
    }, 1500);
  </script>
</body>
</html>`;

    res.send(html);
  }
}
