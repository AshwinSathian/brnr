import React, { useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  REPORT_CATEGORIES,
  REPORT_NOTE_MAX_LEN,
  type ReportCategory,
} from "@brnr/contracts";
import type { ReportPreviewItem } from "../chat/session";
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
  getReportableMessages: () => ReportPreviewItem[];
  onSubmit: (
    category: ReportCategory,
    messages: ReportPreviewItem[],
    note?: string,
  ) => Promise<{ reportId: string }>;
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

/** Words for a failed report that say whether trying again can help. */
function reportError(err: unknown): string {
  const { status, code } = (err ?? {}) as { status?: number; code?: string };
  if (code === "REPORT_LIMIT") return "You've sent the most reports this chat allows (3). To end it for both of you, use Wipe chat.";
  if (code === "TOO_LARGE") return "These messages are too long for one report. Report a single message instead.";
  if (status === 429) return "Too many tries from this network. Wait a minute, then try again.";
  if (status === 503) return "Reports can't be taken right now. Try again later.";
  return "Couldn't send the report. Check your connection, then try again.";
}

export function ReportModal({
  open,
  onClose,
  getReportableMessages,
  onSubmit,
  singleMessage = false,
  returnFocus,
}: Props): React.ReactElement {
  // None until they choose: a preselected category would be our guess sent as theirs.
  const [category, setCategory] = useState<ReportCategory | null>(null);
  const [note, setNote] = useState("");
  const [previewMessages, setPreviewMessages] = useState<ReportPreviewItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-snapshot the bundle every time the modal opens — this is what's
  // shown in the preview and exactly what gets sent on confirm. Done while
  // rendering, when `open` turns true, so the form never shows the last report's state.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCategory(null);
      setNote("");
      setError(null);
      setSubmitting(false);
      setPreviewMessages(getReportableMessages());
    }
  }

  async function handleConfirm() {
    if (previewMessages.length === 0 || !category) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(category, previewMessages, note.trim() || undefined);
      onClose();
    } catch (err) {
      setError(reportError(err));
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
          // Send stays off until they choose; this says why, and Send points at it.
          after={!category && previewMessages.length > 0 ? <p id="report-category-hint" className="helper">Choose a category to send the report.</p> : undefined}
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
                        {m.mine ? "You" : "Them"}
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
            disabled={previewMessages.length === 0 || !category}
            aria-describedby={!category && previewMessages.length > 0 ? "report-category-hint" : undefined}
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
