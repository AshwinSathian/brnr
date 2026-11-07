// Runs before the app (ZWQ-1): zod would probe `new Function` once, which our CSP
// (script-src 'self') blocks and Chrome reports as an Issue. jitless skips the probe.
(globalThis.__zod_globalConfig ??= {}).jitless = true;
