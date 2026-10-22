# @brnr/e2ee on Hermes: worst-case timing (plan §6.4, checkpoint 4)

Recorded 2026-10-22 with `scripts/hermes-bench/run.sh`, @brnr/e2ee 1.0.0, on the owner's
Apple-silicon laptop using the Hermes CLI that ships with React Native 0.81
(`node_modules/react-native/sdks/hermesc/osx-bin/hermes`, bytecode compiled with `hermesc -O`,
code lowered with `@react-native/babel-preset` as Metro does). Five runs each, median shown.

| Scenario (SPEC §17) | Hermes | Node 24.19 |
| --- | --- | --- |
| Decrypt needing 1,000 previous-chain skips, one DH ratchet and 1,000 current-chain skips | 602 ms | 19 ms |
| Conflict-flow accept with 4-DH plus its decrypt | 89 ms | 7 ms |
| `parseState` of a state holding 2,000 skipped keys | 36 ms | 4 ms |

Not yet measured: a real device. A phone is likely 1.5–3× slower than this laptop, so the worst
case could block the JS thread for one to two seconds. Only a peer or server that forces 2,000
skipped keys reaches it; normal traffic needs one or two KDF steps per message. Measure in a
development build on the slowest supported device before release.
