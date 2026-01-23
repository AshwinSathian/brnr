import { Injectable } from '@nestjs/common';

export type BurnerUser = {
  userId: string; // UUID
  createdAt: Date;
};

export abstract class BurnerUserRepo {
  abstract create(user: BurnerUser): void;
  abstract exists(userId: string): boolean;
}

@Injectable()
export class InMemoryBurnerUserRepo implements BurnerUserRepo {
  private readonly users = new Map<string, BurnerUser>();

  create(user: BurnerUser): void {
    this.users.set(user.userId, user);
  }

  exists(userId: string): boolean {
    return this.users.has(userId);
  }
}

// TODO(Epic later): replace with Postgres/Prisma repository.
