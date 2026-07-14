import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { RedisService } from './../src/redis/redis.service';

class MockRedisService {
  async onModuleInit() {}
  async onModuleDestroy() {}
}

describe('Health (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.JWT_ACCESS_SECRET =
      process.env.JWT_ACCESS_SECRET ?? 'x'.repeat(32);
    process.env.JWT_REFRESH_SECRET =
      process.env.JWT_REFRESH_SECRET ?? 'y'.repeat(32);
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://unused';
    process.env.REDIS_KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'brnr:';
    process.env.REPORT_BUNDLE_ENCRYPTION_KEY =
      process.env.REPORT_BUNDLE_ENCRYPTION_KEY ?? 'a'.repeat(64);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RedisService)

      .useValue(new MockRedisService() as unknown as RedisService)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health', async () => {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    await request(app.getHttpServer()).get('/health').expect(200).expect({
      ok: true,
    });
  });
});
