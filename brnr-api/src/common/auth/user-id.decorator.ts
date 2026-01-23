import { createParamDecorator, ExecutionContext } from '@nestjs/common';

type JwtUser = { userId: string };

export const UserId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<{ user?: JwtUser }>();
    return req.user?.userId;
  },
);
