const REPO = "https://github.com/AshwinSathian/brnr";

/**
 * Where this build's source is (AGPL-3.0 §13): the commit a release was built from, read from its
 * id (`<stamp>-<sha>`, scripts/release.mjs), or the repository itself for dev and dirty builds.
 */
export function sourceUrl(buildId: string | undefined): string {
  const sha = buildId?.match(/^\d{8}T\d{6}-([0-9a-f]{7,40})$/)?.[1];
  return sha ? `${REPO}/tree/${sha}` : REPO;
}
