import * as Sentry from '@sentry/node';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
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
  });

  const logger = app.get(AppLogger);
  app.useLogger(logger);

  app.enableShutdownHooks();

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
