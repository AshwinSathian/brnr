import React, { useEffect, useRef, useState } from "react";
import { Copy, QrCode as QrIcon, ScanLine, ShieldCheck } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { QrCode } from "../ui/QrCode";
import { copyText } from "../../lib/share";

type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = new (opts: { formats: string[] }) => Detector;
const BarcodeDetectorImpl = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
/** Scanning needs the Shape Detection API (Chrome on Android and macOS); elsewhere it's hidden. */
const canScan = () => !!BarcodeDetectorImpl && !!navigator.mediaDevices?.getUserMedia;

type Props = {
  open: boolean;
  onClose: () => void;
  groups: ReadonlyArray<string> | null;
  verified: boolean;
  onMarkVerified: () => Promise<boolean>;
  /** Our side's QR (the library's direction-bound payload). */
  getQr: () => Promise<string | null>;
  onScanned: (text: string) => Promise<"match" | "mismatch" | "failed">;
  returnFocus?: React.RefObject<HTMLElement | null>;
};

const MARK_FAILED = "Couldn't mark it verified. Your contact's keys may have changed.";

/**
 * The one safety-number dialog (L4): opened from the header chip, the ⋮ menu and the joined
 * row. Digits first, in a fixed 4- (or 3-) column grid so groups never re-flow (A11Y-10).
 * Feedback goes in the dialog's own status line: toasts sit under the backdrop (UX-21).
 */
export function SafetyNumberDialog({ open, onClose, groups, verified, onMarkVerified, getQr, onScanned, returnFocus }: Props): React.ReactElement {
  const [qr, setQr] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const copyRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    setQr(null);
    setScanning(false);
    setStatus(null);
    onClose();
  };
  const mark = async () => {
    const ok = await onMarkVerified();
    setStatus(ok ? { text: "Verified by you." } : { text: MARK_FAILED, error: true });
    // The button that had focus is gone once verified.
    copyRef.current?.focus();
  };

  return (
    <Dialog open={open} onClose={close} title="Safety number" returnFocus={returnFocus}>
      <div className="dialog-body">
        {groups ? (
          <>
            {/* role=list: Safari drops list semantics from list-style:none lists. */}
            <ol role="list" className="safety-grid mono" translate="no" aria-label="Safety number, 12 groups">
              {groups.map((g, i) => (
                <li key={i} aria-label={`Group ${i + 1} of 12: ${g.split("").join(" ")}`}>
                  {g}
                </li>
              ))}
            </ol>
            <p className="body-text">
              Read these 12 groups to your contact on a call or in person. If every group matches, no one is
              sitting between you.
            </p>
            {verified ? (
              <p className="safety-verified">
                <ShieldCheck size={18} aria-hidden="true" />
                Verified by you
              </p>
            ) : (
              <Button block icon={<ShieldCheck size={16} />} onClick={() => void mark()}>
                They match. Mark verified.
              </Button>
            )}
            <div className="start-row">
              <Button
                ref={copyRef}
                variant="secondary"
                icon={<Copy size={16} />}
                onClick={() =>
                  void copyText(groups.join(" ")).then((r) =>
                    setStatus(r === "copied" ? { text: "Safety number copied." } : { text: "Couldn't copy it.", error: true }),
                  )
                }
              >
                Copy
              </Button>
              <Button
                variant="secondary"
                icon={<QrIcon size={16} />}
                aria-expanded={qr !== null}
                onClick={() => {
                  setScanning(false);
                  if (qr) setQr(null);
                  else void getQr().then(setQr);
                }}
              >
                {qr ? "Hide QR" : "Show QR"}
              </Button>
              {canScan() && (
                <Button
                  variant="secondary"
                  icon={<ScanLine size={16} />}
                  aria-expanded={scanning}
                  onClick={() => {
                    setScanning((v) => !v);
                    setQr(null);
                    setStatus(null);
                  }}
                >
                  {scanning ? "Stop scanning" : "Scan their QR"}
                </Button>
              )}
            </div>
            {qr && (
              <div className="safety-qr">
                <QrCode text={qr} label="QR code of your safety number" />
                <p className="helper">Your contact scans this with BRNR on their phone.</p>
              </div>
            )}
            {scanning && (
              <Scanner
                onFound={(text) => {
                  setScanning(false);
                  void onScanned(text).then((r) =>
                    setStatus(
                      r === "match"
                        ? { text: "It matches. Marked verified." }
                        : r === "failed"
                          ? { text: MARK_FAILED, error: true }
                          : { text: "That QR doesn't match. Don't mark this chat verified.", error: true },
                    ),
                  );
                }}
                onError={() => {
                  setScanning(false);
                  setStatus({ text: "Couldn't use the camera. Compare the digits instead.", error: true });
                }}
              />
            )}
          </>
        ) : (
          <p className="body-text">
            Your safety number appears once your keys are exchanged, a few seconds after your contact joins.
          </p>
        )}
        <p className={status?.error ? "error-text" : "helper"} role="status">
          {status?.text ?? ""}
        </p>
      </div>
    </Dialog>
  );
}

/** Camera preview that reads QR codes until it finds a BRNR safety-number QR. */
function Scanner({ onFound, onError }: { onFound: (text: string) => void; onError: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onFound, onError });
  cb.current = { onFound, onError };
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let live = true;
    const detector = new BarcodeDetectorImpl!({ formats: ["qr_code"] });
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then(async (s) => {
        // Closed while the camera was starting: stop it, or the light stays on.
        if (!live || !video.current) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.current.srcObject = s;
        await video.current.play();
        if (!live) return;
        timer = setInterval(() => {
          if (!video.current) return;
          void detector.detect(video.current).then((codes) => {
            const code = codes.find((c) => c.rawValue.startsWith("brnr-sn:"));
            if (code && live) {
              live = false;
              cb.current.onFound(code.rawValue);
            }
          }, () => undefined);
        }, 300);
      })
      .catch(() => live && cb.current.onError());
    return () => {
      live = false;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return <video ref={video} className="safety-scan" muted playsInline aria-label="Camera preview" />;
}
