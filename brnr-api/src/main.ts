import * as Sentry from '@sentry/node';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AppLogger } from './common/logger/logger.service';

async function bootstrap() {
  // GlitchTip error tracking — DSN is optional; omit to disable.
  // Privacy: stack frame locals are never attached (sendDefaultPii = false).
  if (process.env.GLITCHTIP_DSN) {
    Sentry.init({
      dsn: process.env.GLITCHTIP_DSN,
      sendDefaultPii: false,
      environment: process.env.NODE_ENV ?? 'development',
    });
  }
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });

  // express isn't a direct dependency (only hoisted via @nestjs/platform-express),
  // so a static import can't be relied on to resolve consistently.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const express = require('express') as typeof import('express');
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  const logger = app.get(AppLogger);
  app.useLogger(logger);

  app.enableShutdownHooks();

  // Reused for both CORS and the CSP connect-src below, so the browser-facing
  // app origin(s) are configured in exactly one place.
  const allowedOrigins = (
    process.env.ALLOWED_ORIGIN ?? 'https://brnr.ashwinsathian.com'
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Security headers. CSP is intentionally strict: no unsafe-inline/eval for
  // scripts, connect-src scoped to the configured app origin(s). X-Frame-Options
  // and X-Content-Type-Options are covered by helmet's defaults.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", ...allowedOrigins],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  if (process.env.NODE_ENV !== 'production') {
    // Swagger UI (mounted below, dev/staging only) needs inline scripts/styles
    // to bootstrap. Registered after the strict helmet() above, so this
    // overwrites the CSP header for /v1/docs specifically — `{ contentSecurityPolicy: false }`
    // would *not* do this (it would simply skip setting a header, leaving the
    // stricter one from the global middleware in place). The real API routes
    // are unaffected.
    app.use(
      '/v1/docs',
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:'],
            connectSrc: ["'self'", ...allowedOrigins],
          },
        },
      }),
    );
  }

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.setGlobalPrefix('v1', { exclude: ['c/:chatId', 'metrics'] });

  if (process.env.NODE_ENV !== 'production') {
    const doc = new DocumentBuilder()
      .setTitle('BRNR API')
      .setDescription(
        'Privacy-first ephemeral messaging API. ' +
          'All chat traffic is end-to-end encrypted (X3DH + Double Ratchet v2). ' +
          'No PII is stored server-side.',
      )
      .setVersion('1')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, doc);
    SwaggerModule.setup('v1/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);

  logger.log('api_started', { port });
}

void bootstrap();
