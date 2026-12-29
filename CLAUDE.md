# BRNR

Setup and tests: `DEVELOPMENT.md`. Rules for changes: `CONTRIBUTING.md`. Deploy, rollback and production checks: `MAINTENANCE.md`; read its section before deploying anything.

## Check

- Install with `npm ci --ignore-scripts && npm run build:contracts && npx husky`. The other packages import the compiled contracts, so rebuild them after any change in `brnr-contracts/src/`.
- One web test: `cd brnr-web && npx vitest run src/styles/contrast.test.ts`. One worker test: `cd brnr-worker && node --test --test-timeout=300000 test/s5-drops.test.mjs`.
- `npm -w brnr-worker test` and `npm run test:scripts` name their files one by one. Add a new test file to the script, or it never runs.
- The commit hook runs `npm test`. The push hook runs `npm run check:all`, which is slow: allow for it instead of assuming a hang.

## Traps

- To check that the web app compiles, run `npm -w brnr-web run typecheck`, not its `build`: `build` switches `brnr-web/dist`, which the next upload sends live.
- CI runs only by hand, but `main` requires its result. Start it on the branch with `gh workflow run ci.yml --ref <branch>` before merging.
- Git hooks export `GIT_DIR` and `GIT_INDEX_FILE`. A test or script that runs git in a temporary folder must unset them, or it writes to this repository.
- Shell scripts run on macOS and on Ubuntu in CI, so they must work with both BSD and GNU tools.
- When the socket protocol or the create body changes, deploy `brnr-worker` before `brnr-web`.

## Security and copy

- Never log seat secrets, chat codes, message text or keys, and store no personal data on the server. Whatever a room stores must be deleted when the chat ends.
- A change to the `brnr-e2ee` version, `brnr-contracts/src/e2ee/` or `brnr-web/src/crypto/` needs a note in the pull request on why it is safe.
- Text that users see follows `docs/voice.md`. If `scripts/claims.test.mjs` fails, fix the text, not the test's list. Don't claim or imply an independent audit.
