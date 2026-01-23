import { IsInt, IsString, IsUUID, Min, MinLength } from "class-validator";

export const BRNR_AUTH_ROUTES = {
  root: "auth",
  burner: "burner",
  refresh: "refresh",
  me: "me",
} as const;

export enum BrnrJwtTokenType {
  Access = "access",
  Refresh = "refresh",
}

// convenience constant to avoid enum “magic” at callsites
export const BRNR_JWT_TOKEN_TYPE = BrnrJwtTokenType;

export class BrnrRefreshRequestDto {
  @IsString()
  @MinLength(1)
  refreshToken!: string;
}

export class BrnrBurnerResponseDto {
  @IsUUID()
  userId!: string;

  @IsString()
  @MinLength(1)
  accessToken!: string;

  @IsString()
  @MinLength(1)
  refreshToken!: string;

  @IsInt()
  @Min(1)
  accessExpiresInSec!: number;

  @IsInt()
  @Min(1)
  refreshExpiresInSec!: number;
}

export class BrnrRefreshResponseDto extends BrnrBurnerResponseDto {}

export class BrnrMeResponseDto {
  @IsUUID()
  userId!: string;
}
