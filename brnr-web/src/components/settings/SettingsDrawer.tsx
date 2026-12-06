import React, { useId, useState } from "react";
import { Moon, Sun, Monitor, ChevronRight } from "lucide-react";
import { NICKNAME_MAX_LEN } from "@brnr/contracts";
import { Dialog } from "../ui/Dialog";
import { Toggle } from "../ui/Toggle";
import { usePreferences } from "../../hooks/usePreferences";
import { RadioGroup } from "../ui/RadioGroup";
import { isComposing } from "../ui/ime";
import type { ThemeMode } from "../../state/preferences";
import { sourceUrl } from "../../lib/source";

type Props = {
  open: boolean;
  onClose: () => void;
  themeMode: ThemeMode;
  showReadReceipts: boolean;
  onThemeChange: (mode: ThemeMode) => void;
  onReadReceiptsChange: (v: boolean) => void;
  /** Where focus goes on close when the opener is gone (e.g. a menu item). */
  returnFocus?: React.RefObject<HTMLElement | null>;
  /** Chat-scoped nickname UI (only when inside a chat) */
  myNickname?: string | null;
  onSetNickname?: (nickname: string) => void;
};

const THEME_OPTIONS = [
  { value: "system", label: "System", icon: <Monitor size={16} aria-hidden="true" /> },
  { value: "light", label: "Light", icon: <Sun size={16} aria-hidden="true" /> },
  { value: "dark", label: "Dark", icon: <Moon size={16} aria-hidden="true" /> },
] as const;

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="settings-section">
      <h3 className="section-label">{title}</h3>
      <div className="card">{children}</div>
    </section>
  );
}

export function SettingsDrawer({
  open,
  onClose,
  themeMode,
  showReadReceipts,
  onThemeChange,
  onReadReceiptsChange,
  returnFocus,
  myNickname,
  onSetNickname,
}: Props): React.ReactElement {
  const { prefs, setDiscreet } = usePreferences();
  const [nicknameDraft, setNicknameDraft] = useState(myNickname ?? "");
  const nickId = useId();
  const nickHelpId = useId();

  // The draft starts over from the saved name whenever it changes or the drawer opens or
  // closes, while rendering rather than a render later.
  const [draftFrom, setDraftFrom] = useState({ myNickname, open });
  if (draftFrom.myNickname !== myNickname || draftFrom.open !== open) {
    setDraftFrom({ myNickname, open });
    setNicknameDraft(myNickname ?? "");
  }

  return (
    <Dialog open={open} onClose={onClose} title="Settings" variant="drawer" returnFocus={returnFocus}>
      <div className="settings">
        <Section title="Appearance">
          <RadioGroup legend="Theme" hideLegend value={themeMode} options={THEME_OPTIONS} onChange={onThemeChange} />
        </Section>

        <Section title="Privacy">
          <Toggle
            checked={showReadReceipts}
            onChange={onReadReceiptsChange}
            label="Read receipts"
            description="Send yours and see when they read your messages"
          />
          <Toggle
            checked={prefs.discreet}
            onChange={setDiscreet}
            label="Discreet mode"
            description="Message text stays blurred until you press or hover it, and BRNR blurs when you switch away."
          />
        </Section>

        {onSetNickname && (
          <Section title="This chat">
            <label htmlFor={nickId} className="toggle-label">Nickname</label>
            <p id={nickHelpId} className="body-text settings-help">
              Shown only to them, in this chat. It's end-to-end encrypted, like your messages.
            </p>
            <input
              id={nickId}
              type="text"
              className="field"
              aria-describedby={nickHelpId}
              value={nicknameDraft}
              onChange={(e) => setNicknameDraft(e.target.value.slice(0, NICKNAME_MAX_LEN))}
              onBlur={() => onSetNickname(nicknameDraft)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !isComposing(e)) {
                  onSetNickname(nicknameDraft);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Your nickname in this chat"
              maxLength={NICKNAME_MAX_LEN}
            />
          </Section>
        )}

        <Section title="Quick exit">
          <p className="helper">
            {/* Said for the keyboard in hand: Esc means nothing on a phone. */}
            {matchMedia("(pointer: fine)").matches
              ? "In a chat, press Esc twice, or choose Quick exit, to leave BRNR for a blank page."
              : "In a chat, choose Quick exit in the ⋮ menu to leave BRNR for a blank page."}{" "}
            The chat stays open: anyone using this browser can still open it from its link or code, including from
            the history.
          </p>
        </Section>

        <Section title="About">
          <p className="toggle-label" translate="no">BRNR</p>
          <p className="helper">Burner chats for two, with no accounts.</p>
          {/* A new tab: the drawer opens during a chat, and leaving would end it here. */}
          <a href="https://brnr.ashwinsathian.com/privacy" target="_blank" rel="noopener noreferrer" className="settings-link">
            Privacy policy
            <ChevronRight size={16} className="icon-dir" aria-hidden="true" />
          </a>
          <a href={sourceUrl(import.meta.env.VITE_BUILD_ID)} target="_blank" rel="noopener noreferrer" className="settings-link">
            Source code
            <ChevronRight size={16} className="icon-dir" aria-hidden="true" />
          </a>
        </Section>

        <p className="helper settings-foot">
          Messages are end-to-end encrypted. The encryption hasn't been independently audited.
        </p>
      </div>
    </Dialog>
  );
}
