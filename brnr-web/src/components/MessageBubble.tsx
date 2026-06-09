import React from "react";
import { parseMediaBody } from "../mediaUtils";
import type { DecryptedMessage } from "../hooks/useChatSession";

type Props = {
  msg: DecryptedMessage;
  mine: boolean;
};

const TIME_FMT = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" });

export function MessageBubble({ msg, mine }: Props): React.ReactElement {
  const text = msg.plaintext;
  const time = TIME_FMT.format(new Date(msg.createdAt));
  const mediaPayload = text ? parseMediaBody(text) : null;

  const bubbleStyle: React.CSSProperties = {
    maxWidth: 340,
    padding: "8px 12px",
    borderRadius: mine ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
    background: mine ? "linear-gradient(135deg,#7C3AED,#5B21B6)" : "#27272a",
    color: "#fafafa",
    wordBreak: "break-word",
    boxShadow: "0 1px 4px rgba(0,0,0,0.3)",
    fontSize: 15,
    lineHeight: 1.4,
  };

  const wrapStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    alignItems: mine ? "flex-end" : "flex-start",
    marginBottom: 2,
  };

  const timeStyle: React.CSSProperties = {
    fontSize: 11,
    color: "#71717a",
    marginTop: 3,
    userSelect: "none",
  };

  const renderBody = () => {
    if (mediaPayload) {
      return (
        <MediaPreview
          id={mediaPayload._brnrMedia.id}
          keyB64={mediaPayload._brnrMedia.keyB64}
          nonceB64={mediaPayload._brnrMedia.nonceB64}
          mime={mediaPayload._brnrMedia.mime}
        />
      );
    }
    if (text === null) {
      return <span style={{ opacity: 0.5, fontStyle: "italic" }}>Encrypted…</span>;
    }
    return <>{text}</>;
  };

  return (
    <div style={wrapStyle}>
      <div style={bubbleStyle}>{renderBody()}</div>
      <span style={timeStyle}>{time}</span>
    </div>
  );
}

// Minimal media preview — fetch + decrypt + render
import nacl from "tweetnacl";
import * as naclUtil from "tweetnacl-util";
import { apiRequest } from "../api/client";

function MediaPreview({
  id,
  keyB64,
  nonceB64,
  mime,
}: {
  id: string;
  keyB64: string;
  nonceB64: string;
  mime: string;
}): React.ReactElement {
  const [src, setSrc] = React.useState<string | null>(null);
  const [err, setErr] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const blobB64 = await apiRequest<string>({ method: "GET", path: `media/${id}`, auth: true });
        const blobBytes = naclUtil.decodeBase64(blobB64);
        const nonce = blobBytes.slice(0, nacl.secretbox.nonceLength);
        const cipher = blobBytes.slice(nacl.secretbox.nonceLength);
        const key = naclUtil.decodeBase64(keyB64);
        const plain = nacl.secretbox.open(cipher, nonce, key);
        if (!plain) { if (!cancelled) setErr(true); return; }
        const b64 = naclUtil.encodeBase64(plain);
        if (!cancelled) setSrc(`data:${mime};base64,${b64}`);
      } catch {
        if (!cancelled) setErr(true);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [id, keyB64, nonceB64, mime]);

  if (err) return <span style={{ opacity: 0.5 }}>Media unavailable</span>;
  if (!src) return <span style={{ opacity: 0.5 }}>Loading…</span>;

  if (mime.startsWith("image/")) {
    return (
      <img
        src={src}
        alt="attachment"
        style={{ maxWidth: 280, maxHeight: 220, borderRadius: 10, display: "block" }}
      />
    );
  }

  return (
    <audio controls src={src} style={{ maxWidth: 260, display: "block" }} />
  );
}
