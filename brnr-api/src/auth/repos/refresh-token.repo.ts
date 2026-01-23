import { Injectable } from '@nestjs/common';

export type RefreshTokenRecord = {
  userId: string; // UUID
  tokenHash: string; // sha256 of raw refresh token
  jti: string; // UUID
  createdAt: Date;
  expiresAt: Date;
};

export abstract class RefreshTokenRepo {
  abstract upsert(record: RefreshTokenRecord): void;
  abstract getByUserId(userId: string): RefreshTokenRecord | undefined;
  abstract deleteByUserId(userId: string): void;
}

@Injectable()
export class InMemoryRefreshTokenRepo implements RefreshTokenRepo {
  private readonly byUserId = new Map<string, RefreshTokenRecord>();

  upsert(record: RefreshTokenRecord): void {
    this.byUserId.set(record.userId, record);
  }

  getByUserId(userId: string): RefreshTokenRecord | undefined {
    return this.byUserId.get(userId);
  }

  deleteByUserId(userId: string): void {
    this.byUserId.delete(userId);
  }
}

// TODO(Epic later): replace with Postgres/Prisma repository (store hashes only, index by userId, jti).
