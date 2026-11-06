import React, { Profiler } from "react";

/**
 * Counts commits per message bubble in a VITE_PROFILE build (window.__brnrRenders), so e2e can
 * check that a typing event re-renders no bubble (CQ-3). A plain pass-through otherwise.
 */
export function RenderCount({ id, children }: { id: string; children: React.ReactNode }): React.ReactElement {
  if (import.meta.env.VITE_PROFILE !== "1") return <>{children}</>;
  return (
    <Profiler
      id={id}
      onRender={(pid) => {
        const w = window as unknown as { __brnrRenders?: Record<string, number> };
        (w.__brnrRenders ??= {})[pid] = (w.__brnrRenders[pid] ?? 0) + 1;
      }}
    >
      {children}
    </Profiler>
  );
}
