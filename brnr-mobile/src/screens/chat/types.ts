import type { MessageEnvelope, UUID } from "@brnr/contracts";

export type LocalPending = Readonly<{
  localId: string;
  createdAt: string;
  text: string;
  status: "pending" | "sent" | "failed";
  clientMessageId: UUID;
  serverMessageId?: UUID;
}>;

export type Row =
  | { kind: "server"; m: MessageEnvelope }
  | { kind: "local"; l: LocalPending };
