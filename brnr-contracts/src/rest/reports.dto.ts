import type { ReportDisclosure } from "brnr-e2ee";

/**
 * One disclosed message (D14): the stored envelope's id, the MessageV3 the server relayed,
 * its message key and the plaintext. The server checks the message against what it stored
 * and the key against the ciphertext, so a reporter cannot invent what their contact said.
 */
export type ReportDisclosureItem = ReportDisclosure["items"][number];

/** How the server judged one item. Only "other" items can be verified. */
export type ReportedItemVerdict = Readonly<{
  envelopeId: string;
  verified: boolean;
  senderSeat: "self" | "other" | "unknown";
  plaintext: string;
}>;

export type ReportResponseDto = {
  ok: true;
  reportId: string;
  items: Omit<ReportedItemVerdict, "plaintext">[];
};
