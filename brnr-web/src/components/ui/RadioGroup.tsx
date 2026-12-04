import React, { useId } from "react";

type Option<T extends string> = { value: T; label: string; icon?: React.ReactNode };

type Props<T extends string> = {
  legend: string;
  /** null: nothing chosen yet. */
  value: T | null;
  options: ReadonlyArray<Option<T>>;
  onChange: (value: T) => void;
  /** Visually hide the legend when a visible heading already names the group. */
  hideLegend?: boolean;
  className?: string;
  /** Drawn after the options, inside the group (the TTL fuse). */
  after?: React.ReactNode;
};

/** fieldset/legend with visible native radios inside label chips. */
export function RadioGroup<T extends string>({
  legend,
  value,
  options,
  onChange,
  hideLegend = false,
  className,
  after,
}: Props<T>): React.ReactElement {
  const name = useId();
  return (
    <fieldset className={className ? `radio-group ${className}` : "radio-group"}>
      <legend className={hideLegend ? "sr-only" : "section-label"}>{legend}</legend>
      <div className="radio-options">
        {options.map((o) => (
          <label key={o.value} className="radio-chip" data-checked={o.value === value}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={o.value === value}
              onChange={() => onChange(o.value)}
            />
            {o.icon}
            {o.label}
          </label>
        ))}
      </div>
      {after}
    </fieldset>
  );
}
