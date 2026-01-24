# @brnr/contracts

TypeScript-only shared contracts used by **BRNR API** and **BRNR Mobile**.

This package contains the event names, DTO shapes, and shared constants (like message TTL and max length) so the backend and mobile app stay in lockstep.

## Scripts

From the repo root:

```bash
npm -w @brnr/contracts run build
npm -w @brnr/contracts run typecheck
```

## Notes

- Output is compiled to `dist/` and is workspace-consumed by the API and mobile packages.
- Avoid adding runtime behavior here; keep this package as small and stable as possible.

## Troubleshooting

### Workspace build issues

If you see type errors across packages, rebuild contracts first:

```bash
npm -w @brnr/contracts run build
```

### Clean rebuild

```bash
rm -rf brnr-contracts/dist
npm -w @brnr/contracts run build
```
