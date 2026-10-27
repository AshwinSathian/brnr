import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  registerDecorator,
  type ValidationOptions,
} from "class-validator";
import type { ReportDisclosureV1 } from "@brnr/e2ee";
import { MAX_MESSAGE_BODY_LEN } from "../limits";
import { SEAT_SECRET_REGEX } from "./chats.dto";

export const BRNR_REPORTS_ROUTES = {
  root: "chats",
  reports: "reports",
} as const;

export const REPORT_CATEGORIES = [
  "SPAM",
  "THREATENING",
  "INAPPROPRIATE",
  "OTHER",
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

/** A report carries at most 20 messages. */
export const REPORT_MAX_MESSAGES = 20 as const;
export const REPORT_NOTE_MAX_LEN = 500 as const;

/** Reports are retained 30 days for founder review, then auto-purged. */
export const REPORT_TTL_SEC = 2_592_000 as const;

/**
 * One disclosed message (D14): the stored envelope's id, the MessageV2 the server relayed,
 * its message key and the plaintext. The server checks the message against what it stored
 * and the key against the ciphertext, so a reporter cannot invent what their contact said.
 */
export type ReportDisclosureItem = ReportDisclosureV1["items"][number];

function isDisclosureItem(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const m = v as Record<string, unknown>;
  return (
    typeof m.envelopeId === "string" &&
    m.envelopeId.length <= 64 &&
    typeof m.message === "object" &&
    m.message !== null &&
    typeof m.messageKey === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(m.messageKey) &&
    typeof m.plaintext === "string" &&
    m.plaintext.length <= MAX_MESSAGE_BODY_LEN
  );
}

/**
 * A plain class-validator constraint rather than @ValidateNested: @Type() needs the
 * reflect-metadata polyfill at decoration time, which only the API bootstrap guarantees.
 */
function IsDisclosureItemArray(
  validationOptions?: ValidationOptions,
): (object: object, propertyName: string) => void {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: "isDisclosureItemArray",
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return (
            Array.isArray(value) &&
            value.length >= 1 &&
            value.length <= REPORT_MAX_MESSAGES &&
            value.every(isDisclosureItem)
          );
        },
        defaultMessage(): string {
          return `items must be 1-${REPORT_MAX_MESSAGES} report disclosure items`;
        },
      },
    });
  };
}

export class ReportRequestDto {
  @IsString()
  code!: string;

  /** The reporter must hold a seat in the chat. */
  @IsString()
  @Matches(SEAT_SECRET_REGEX)
  seatSecret!: string;

  @IsIn(REPORT_CATEGORIES)
  category!: ReportCategory;

  @IsDisclosureItemArray()
  items!: ReportDisclosureItem[];

  @IsOptional()
  @IsString()
  @MaxLength(REPORT_NOTE_MAX_LEN)
  note?: string;
}

/** How the server judged one item. Only "other" items can be verified. */
export type ReportedItemVerdict = Readonly<{
  envelopeId: string;
  verified: boolean;
  senderSeat: "self" | "other" | "unknown";
  plaintext: string;
}>;

export class ReportResponseDto {
  ok!: true;
  reportId!: string;
  items!: Omit<ReportedItemVerdict, "plaintext">[];
}
