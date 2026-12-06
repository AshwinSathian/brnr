import React, { useEffect, useRef } from "react";

/**
 * The frame of the link pages (/r, /s, /a): the wordmark, one heading that takes focus on each
 * new state (so a screen reader hears it), then whatever the state needs. As JoinPage's screens.
 */
export function DropScreen({
  title,
  heading,
  children,
}: {
  /** The tab title. */
  title: string;
  heading: string;
  children?: React.ReactNode;
}): React.ReactElement {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => h1.current?.focus(), [heading]);
  return (
    <main className="center-screen drop-screen">
      <title>{`${title} · BRNR`}</title>
      <meta name="robots" content="noindex" />
      <p className="wordmark ended-wordmark" translate="no" aria-hidden="true">BRNR</p>
      <h1 ref={h1} tabIndex={-1} className="ended-title">{heading}</h1>
      {children}
    </main>
  );
}

/** One line under the heading. */
export const Line = ({ children }: { children: React.ReactNode }) => <p className="body-text ended-body">{children}</p>;
