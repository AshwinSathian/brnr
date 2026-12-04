# brnr-e2ee 2.0 timing

`scripts/hermes-bench/bench.mjs` times brnr-e2ee 2.0.0 (protocol 3). It measures:

- the creator's setup per chat: `generateIdentity`, `generatePrekey`, `buildBundle` and
  `createInvite` (one ML-KEM-1024 keygen each);
- the joiner's checks and founding: `verifyBundle`, then `initiateSession` (one ML-KEM-1024
  encapsulation and three X25519);
- the creator's accept: `acceptSession` (one ML-KEM-1024 keygen and one decapsulation);
- one `encrypt`, and one `decrypt` that takes a DH ratchet step;
- the worst case of SPEC §15: a decrypt needing 1,000 skips, a DH ratchet and 1,000 more skips,
  and `parseState` of the resulting state with 2,000 skipped keys;
- `@noble/post-quantum` `ml_kem1024` keygen, encapsulate and decapsulate on their own.

Run it with `bash scripts/hermes-bench/run.sh` (Hermes, then node) or with `--node-only`. The
script bundles brnr-e2ee 2.0.0 from `brnr-contracts/node_modules`, because the root
`node_modules` still holds 1.1.0 for brnr-mobile. The RNG is a fast non-cryptographic PRNG, so
the numbers leave out the cost of `crypto.getRandomValues`.

## Node 24.19, 2026-12-04

Recorded with `run.sh --node-only` on an Apple M4 Pro laptop. Median of 11 runs, from two
consecutive invocations.

| Operation | ms |
| --- | --- |
| `generateIdentity` | 0.23 |
| `generatePrekey` | 0.23 |
| `buildBundle` | 0.40 |
| `createInvite` | 0.49–0.54 |
| `verifyBundle` | 0.16–0.17 |
| `initiateSession` | 4.0–4.2 |
| `acceptSession` | 3.5 |
| `encrypt` | 0.33–0.34 |
| `decrypt` with a DH ratchet | 1.9 |
| Worst-case decrypt (2,000 skips and a DH ratchet) | 16.5–17.1 |
| `parseState` with 2,000 skipped keys | 4.5–4.6 |
| `ml_kem1024.keygen` | 0.37 |
| `ml_kem1024.encapsulate` | 0.40–0.41 |
| `ml_kem1024.decapsulate` | 0.46 |

These are node (V8 with JIT) numbers, not Hermes. **brnr-e2ee 2.0 has not been timed on
Hermes or on a phone.** The library's SPEC §18 estimates 75-180 ms per ML-KEM-1024 operation
under Hermes on a Cortex-A53-class phone; that is a scaled estimate, not a measurement. Per chat
BRNR's creator runs at least three ML-KEM keygens (`buildBundle`, `createInvite`,
`acceptSession`, plus two more each time a reload rebuilds the link) and one decapsulation, and
the joiner one encapsulation.

The last Hermes run was on brnr-e2ee 1.0.0 (2026-10-22): the 1.x worst-case decrypt took 602 ms
on Hermes against 19 ms on node, on an Apple-silicon laptop. Measure 2.0 with `run.sh` without
`--node-only`, and on the slowest supported device, before mobile ships on 2.0.
