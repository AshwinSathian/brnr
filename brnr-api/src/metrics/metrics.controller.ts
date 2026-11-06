import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { MetricsService } from './metrics.service';

/**
 * Prometheus scrape endpoint, for this machine only. Every public request
 * arrives through cloudflared, which always adds CF-Ray / CF-Connecting-IP,
 * so their presence (or a non-loopback peer) means "from the internet".
 * Live counters on a low-traffic privacy app are activity metadata.
 */
export function isLocalScrape(req: Pick<Request, 'ip' | 'headers'>): boolean {
  const peer = req.ip ?? '';
  const loopback =
    peer === '::1' || peer.startsWith('127.') || peer.startsWith('::ffff:127.');
  return loopback && !req.headers['cf-ray'] && !req.headers['cf-connecting-ip'];
}

@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async get(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!isLocalScrape(req)) throw new NotFoundException();
    res.send(await this.metrics.registry.metrics());
  }
}
