import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  registerDecorator,
  type ValidationOptions,
} from "class-validator";
import { MAX_MESSAGE_BODY_LEN } from "../limits";
import { PARTICIPANT_ID_REGEX } from "../ws/chat.types";
import { DevicePlatform } from "./devices.dto";

export const BRNR_REPORTS_ROUTES = {
  root: "chats",
  reportPattern: ":chatId/reports",
} as const;

export const REPORT_CATEGORIES = [
  "SPAM",
  "THREATENING",
  "INAPPROPRIATE",
  "OTHER",
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** "20 messages or 10 minutes, whichever is smaller" — see docs/relaunch/02-trust-safety-compliance.md §3.1. */
export const REPORT_MAX_MESSAGES = 20 as const;
export const REPORT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const REPORT_NOTE_MAX_LEN = 500 as const;

/** Reports are retained 30 days for founder review, then auto-purged. */
export const REPORT_TTL_SEC = 2_592_000 as const;

export type ReportedMessageDto = Readonly<{
  senderParticipantId: string;
  /** Already-decrypted plaintext, client-side only — never re-encrypted for transport. */
  plaintext: string;
  sentAt: string;
}>;

function isReportedMessage(v: unknown): v is ReportedMessageDto {
  if (typeof v !== "object" || v === null) return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.senderParticipantId === "string" &&
    PARTICIPANT_ID_REGEX.test(m.senderParticipantId) &&
    typeof m.plaintext === "string" &&
    m.plaintext.length <= MAX_MESSAGE_BODY_LEN &&
    typeof m.sentAt === "string" &&
    Number.isFinite(Date.parse(m.sentAt))
  );
}

/**
 * Validates `messages` as an array of 1-REPORT_MAX_MESSAGES well-shaped
 * ReportedMessageDto entries. Deliberately avoids class-transformer's
 * `@Type()`/`@ValidateNested()` nested-DTO pattern: `@Type()` calls
 * `Reflect.getMetadata` unconditionally at class-decoration time, which
 * throws unless the `reflect-metadata` polyfill has already been loaded —
 * true in brnr-api's Nest bootstrap, not guaranteed in brnr-mobile/brnr-web
 * bundles or plain test files that import this shared package. A plain
 * class-validator custom constraint has no such dependency.
 */
function IsReportedMessageArray(
  validationOptions?: ValidationOptions,
): (object: object, propertyName: string) => void {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: "isReportedMessageArray",
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            Array.isArray(value) &&
            value.length >= 1 &&
            value.length <= REPORT_MAX_MESSAGES &&
            value.every(isReportedMessage)
          );
        },
        defaultMessage(): string {
          return `messages must be an array of 1-${REPORT_MAX_MESSAGES} valid reported messages`;
        },
      },
    });
  };
}

export class ReportBundleRequestDto {
  @IsIn(REPORT_CATEGORIES)
  category!: ReportCategory;

  @IsReportedMessageArray()
  messages!: ReportedMessageDto[];

  @IsOptional()
  @IsString()
  @MaxLength(REPORT_NOTE_MAX_LEN)
  note?: string;

  @IsEnum(DevicePlatform)
  devicePlatform!: DevicePlatform;
}

export class ReportBundleResponseDto {
  ok!: true;
  reportId!: string;
}
