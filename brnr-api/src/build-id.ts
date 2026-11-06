// The release this process runs. scripts/release.mjs rewrites the emitted build-id.js with the
// release id (`<UTC stamp>-<git sha>`); anything not built by it says 'dev'.
export const BUILD_ID: string = 'dev';
