import React, { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  REPORT_CATEGORIES,
  REPORT_NOTE_MAX_LEN,
  type ReportCategory,
  type ReportedMessageDto,
} from "@brnr/contracts";
import { Dialog } from "./ui/Dialog";
import { RadioGroup } from "./ui/RadioGroup";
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
  returnFocus?: React.RefObject<HTMLElement | null>;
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
  returnFocus,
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
    <Dialog
      open={open}
      onClose={onClose}
      title={singleMessage ? "Report this message" : "Report this chat"}
      wide
      returnFocus={returnFocus}
    >
      <div className="dialog-body">
        <div className="info-block">
          <AlertTriangle size={18} aria-hidden="true" />
          <p className="body-text">
            BRNR can't read your messages, so it never scans them. A report sends us the messages
            below as readable text, decrypted on your device. Nothing goes until you tap Send
            report.
          </p>
        </div>

        <RadioGroup
          legend="Category"
          value={category}
          onChange={setCategory}
          options={REPORT_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))}
        />

        <div>
          <label htmlFor="report-note" className="section-label start-label">Note (optional)</label>
          <textarea
            id="report-note"
            className="field"
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, REPORT_NOTE_MAX_LEN))}
            placeholder="Anything that helps us understand what happened"
            rows={3}
            aria-describedby="report-note-count"
          />
          <p id="report-note-count" className="meta num report-count">
            {note.length}/{REPORT_NOTE_MAX_LEN}
          </p>
        </div>

        <div>
          <h3 className="section-label start-label">What will be sent ({previewMessages.length})</h3>
          {previewMessages.length === 0 ? (
            <p className="helper info-block">No recent messages to include, so there's nothing to report yet.</p>
          ) : (
            <ul className="report-preview">
              {previewMessages.map((m, i) => {
                const reported = singleMessage && i === previewMessages.length - 1;
                return (
                  <li key={i} className="report-item" data-reported={reported || undefined}>
                    <div className="report-item-head">
                      <span className="toggle-label">
                        {m.senderParticipantId === myParticipantId ? "You" : "Them"}
                        {reported ? " · reported" : ""}
                      </span>
                      <span className="meta">{formatSentAt(m.sentAt)}</span>
                    </div>
                    <p className="report-text">{m.plaintext}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && <p className="error-text" role="alert">{error}</p>}

        <div className="dialog-actions">
          <Button
            block
            disabled={previewMessages.length === 0}
            loading={submitting}
            onClick={() => void handleConfirm()}
          >
            Send report
          </Button>
          <Button variant="secondary" block onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
