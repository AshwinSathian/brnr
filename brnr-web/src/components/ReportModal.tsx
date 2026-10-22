import React, { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  REPORT_CATEGORIES,
  REPORT_NOTE_MAX_LEN,
  type ReportCategory,
  type ReportedMessageDto,
} from "@brnr/contracts";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";

const CATEGORY_LABELS: Record<ReportCategory, string> = {
  SPAM: "Spam",
  THREATENING: "Threatening or harassing",
  INAPPROPRIATE: "Inappropriate content",
  OTHER: "Other",
};

type Props = {
  open: boolean;
  onClose: () => void;
  /** Snapshot the eligible bundle fresh each time the modal opens. */
  getReportableMessages: () => ReportedMessageDto[];
  onSubmit: (
    category: ReportCategory,
    messages: ReportedMessageDto[],
    note?: string,
  ) => Promise<{ reportId: string }>;
  /** This device's own participantId, for labeling "You" vs "Them" in the preview. */
  myParticipantId: string | null;
  /** Reporting one message: it is the last one in the bundle, marked in the preview. */
  singleMessage?: boolean;
};

function formatSentAt(iso: string): string {
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function ReportModal({
  open,
  onClose,
  getReportableMessages,
  onSubmit,
  myParticipantId,
  singleMessage = false,
}: Props): React.ReactElement {
  const [category, setCategory] = useState<ReportCategory>("SPAM");
  const [note, setNote] = useState("");
  const [previewMessages, setPreviewMessages] = useState<ReportedMessageDto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-snapshot the bundle every time the modal opens — this is what's
  // shown in the preview and exactly what gets sent on confirm.
  useEffect(() => {
    if (!open) return;
    setCategory("SPAM");
    setNote("");
    setError(null);
    setSubmitting(false);
    setPreviewMessages(getReportableMessages());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function handleConfirm() {
    if (previewMessages.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(category, previewMessages, note.trim() || undefined);
      onClose();
    } catch {
      setError("Couldn't send the report. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={singleMessage ? "Report this message" : "Report this chat"} maxWidth={460}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div
          style={{
            display: "flex",
            gap: 10,
            padding: "12px 14px",
            background: "var(--panel2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)",
          }}
        >
          <AlertTriangle size={18} color="var(--fg)" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.55 }}>
            BRNR can't read your messages, so it never scans them. A report sends us the messages
            below as readable text, decrypted on your device. Nothing goes until you tap Send
            report.
          </p>
        </div>

        <div>
          <label
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: 600,
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              marginBottom: 8,
            }}
          >
            Category
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {REPORT_CATEGORIES.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                style={{
                  padding: "8px 12px",
                  minHeight: 36,
                  borderRadius: "var(--r-md)",
                  background: category === c ? "rgba(255,92,58,0.12)" : "var(--panel2)",
                  border: `1.5px solid ${category === c ? "var(--fg)" : "var(--border)"}`,
                  color: category === c ? "var(--fg)" : "var(--text-muted)",
                  fontSize: 12.5,
                  fontWeight: category === c ? 700 : 400,
                  cursor: "pointer",
                  fontFamily: "var(--font-sans)",
                  transition: "all 150ms",
                }}
              >
                {CATEGORY_LABELS[c]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label
            htmlFor="report-note"
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: 600,
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              marginBottom: 8,
            }}
          >
            Note (optional)
          </label>
          <textarea
            id="report-note"
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, REPORT_NOTE_MAX_LEN))}
            placeholder="Anything that helps us understand what happened"
            rows={3}
            style={{
              width: "100%",
              resize: "vertical",
              padding: "10px 12px",
              background: "var(--panel2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-md)",
              color: "var(--text-primary)",
              fontSize: 13,
              fontFamily: "var(--font-sans)",
              boxSizing: "border-box",
            }}
          />
          <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, textAlign: "right" }}>
            {note.length}/{REPORT_NOTE_MAX_LEN}
          </p>
        </div>

        <div>
          <label
            style={{
              display: "block",
              fontSize: 12,
              fontWeight: 600,
              color: "var(--text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              marginBottom: 8,
            }}
          >
            What will be sent ({previewMessages.length})
          </label>

          {previewMessages.length === 0 ? (
            <p
              style={{
                fontSize: 13,
                color: "var(--text-muted)",
                padding: "12px 14px",
                background: "var(--panel2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-lg)",
              }}
            >
              No recent messages to include, so there's nothing to report yet.
            </p>
          ) : (
            <div
              style={{
                maxHeight: 220,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                padding: 10,
                background: "var(--panel2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-lg)",
              }}
            >
              {previewMessages.map((m, i) => (
                <div
                  key={i}
                  style={{
                    padding: "8px 10px",
                    background: "var(--panel)",
                    borderRadius: "var(--r-md)",
                    border: `1px solid ${singleMessage && i === previewMessages.length - 1 ? "var(--fg)" : "var(--border)"}`,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                      marginBottom: 3,
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-primary)" }}>
                      {m.senderParticipantId === myParticipantId ? "You" : "Them"}
                      {singleMessage && i === previewMessages.length - 1 ? " · reported" : ""}
                    </span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      {formatSentAt(m.sentAt)}
                    </span>
                  </div>
                  <p
                    style={{
                      fontSize: 13,
                      color: "var(--text-primary)",
                      lineHeight: 1.4,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      margin: 0,
                    }}
                  >
                    {m.plaintext}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && (
          <p style={{ fontSize: 12.5, color: "var(--danger)" }}>{error}</p>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Button
            variant="primary"
            size="md"
            fullWidth
            disabled={previewMessages.length === 0}
            loading={submitting}
            onClick={() => void handleConfirm()}
          >
            Send report
          </Button>
          <Button variant="secondary" size="md" fullWidth onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
