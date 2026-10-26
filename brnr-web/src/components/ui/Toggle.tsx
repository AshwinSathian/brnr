import React, { useId } from "react";

type Props = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
};

/** A checkbox with role=switch, stretched over the track so it is the hit area. */
export function Toggle({ checked, onChange, label, description, disabled = false }: Props): React.ReactElement {
  const id = useId();
  const descId = useId();
  return (
    <div className="toggle">
      <span className="toggle-text">
        <label htmlFor={id} className="toggle-label">{label}</label>
        {description && <span id={descId} className="toggle-desc">{description}</span>}
      </span>
      <span className="toggle-ctl">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="toggle-input"
          checked={checked}
          disabled={disabled}
          aria-describedby={description ? descId : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="toggle-track" aria-hidden="true">
          <span className="toggle-thumb" />
        </span>
      </span>
    </div>
  );
}
