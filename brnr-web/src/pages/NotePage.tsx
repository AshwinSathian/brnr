import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Copy, Eye } from "lucide-react";
import { parseNoteLink } from "@brnr/contracts";
import { decryptNote } from "@brnr/contracts/seal";
import { dropStatus, readNote } from "../api/drops";
import { apiErrorKind } from "../api/client";
import { Button } from "../components/ui/Button";
import { DropScreen, Line } from "../components/DropScreen";
import { copyText } from "../lib/share";

type Phase = "checking" | "ready" | "gone" | "offline" | "damaged" | "shown";

/**
 * `/s#<dropId>.<key>`: a note that can be read once. Opening the page only checks it is still
 * there; it is fetched, and deleted from the server, only on Read, so a link previewer can't
 * burn it. The key never leaves this browser. The text stays in memory, never in storage.
 */
export function NotePage(): React.ReactElement {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const link = useMemo(() => parseNoteLink(hash), [hash]);
  const [phase, setPhase] = useState<Phase>("checking");
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!link) return;
    let live = true;
    dropStatus(link.dropId).then(
      (s) => live && setPhase(s.kind === "note" && s.state === "open" ? "ready" : "gone"),
      (err: unknown) => live && setPhase((err as { status?: number }).status === 410 ? "gone" : "offline"),
    );
    return () => {
      live = false;
    };
  }, [link]);

  // The fragment holds the key: once shown, drop it from the address bar and this history entry.
  useEffect(() => {
    if (phase === "shown") history.replaceState(history.state, "", "/s");
  }, [phase]);

  const home = <Button onClick={() => void navigate("/", { replace: true })}>Go to BRNR</Button>;
  if (!link) return <DropScreen title="Note" heading="This link is damaged."><Line>Ask whoever sent it to copy the whole link again.</Line>{home}</DropScreen>;
  if (phase === "checking") return <DropScreen title="Note" heading="Checking the note…" />;
  if (phase === "gone")
    return <DropScreen title="Note" heading="This note is gone."><Line>Someone already read it, or it expired. Notes can be read once.</Line>{home}</DropScreen>;
  if (phase === "damaged")
    return <DropScreen title="Note" heading="This note couldn't be opened."><Line>The link's key doesn't match it. The note is gone from BRNR's server now. Ask them to send a new one.</Line>{home}</DropScreen>;
  if (phase === "offline")
    return <DropScreen title="Note" heading="Can't reach BRNR."><Line>Check your connection, then reload this page.</Line></DropScreen>;

  async function reveal() {
    if (!link || reading) return;
    setReading(true);
    setError("");
    try {
      const { note } = await readNote(link.dropId);
      const t = decryptNote(link.key, note, link.dropId);
      if (t === null) return setPhase("damaged");
      setText(t);
      setPhase("shown");
    } catch (err) {
      if ((err as { status?: number }).status === 410) return setPhase("gone");
      setError(apiErrorKind(err) === "busy" ? "Too many tries from this network. Wait a minute, then try again." : "Couldn't open it. Check your connection, then try again.");
    } finally {
      setReading(false);
    }
  }

  if (phase === "shown")
    return (
      <DropScreen title="Note" heading="Here's the note.">
        <pre className="drop-note mono" translate="no">{text}</pre>
        <Button
          variant="secondary"
          icon={<Copy size={18} />}
          onClick={() => void copyText(text).then((r) => setCopied(r === "copied" ? "Copied." : "Couldn't copy it. Select the text instead."))}
        >
          Copy
        </Button>
        <p className="helper" role="status">{copied}</p>
        <Line>It's gone from BRNR's server now. Closing this page burns the last copy.</Line>
      </DropScreen>
    );

  return (
    <DropScreen title="Note" heading="Someone sent you a note">
      <ul className="invite-facts body-text">
        <li>You can read it once. After that it's gone, for you and for anyone else with this link.</li>
        <li>It's end-to-end encrypted: the key is in your link, not on BRNR's server.</li>
      </ul>
      <Button icon={<Eye size={18} />} loading={reading} onClick={() => void reveal()}>
        Read the note
      </Button>
      <p className="error-text" role="alert">{error}</p>
    </DropScreen>
  );
}
