# Quality Gates

## Required local gate

Run this before opening a PR:

```bash
npm run verify
```

`verify` runs:
- contracts build
- mobile `typecheck`, `lint`, `test`
- api `lint`, `test`, `build`

## UX regression checklist

- Start screen: create chat works, join works with valid chat ID, invalid chat ID blocks join.
- Chat screen: send message works, retry connection banner works when disconnected/error.
- Chat actions: overflow menu opens, disconnect works, panic wipe confirmation flow works.
- Message actions: long press opens actions, delete only appears for local deletable messages.
- Settings: theme switch updates immediately, haptics/sounds toggles persist.

## Accessibility checklist

- Touch targets: all icon-only or compact controls are at least `44x44` points.
- VoiceOver/TalkBack labels: share chat ID, paste chat ID, send message, retry connection, destructive confirmations.
- Message row reading order: sender, message summary, timestamp, status in one focusable element.
- Dynamic Type sanity: Start/Chat/Settings remain usable at larger font sizes; chat ID wraps and remains readable/selectable.
- Reduce Motion: composer/status/menu/confirm-sheet animations are disabled or duration `0` when system Reduce Motion is enabled.
- Contrast sanity: `brnr-mobile/src/styles/contrast.test.ts` passes for key theme/token text/background pairs.

## Release smoke test checklist

- iOS simulator:
  - Start new chat, share chat ID, join from second simulator.
  - Send and receive messages both directions.
  - Trigger connection loss and retry/disconnect flows.
  - Open Settings and toggle theme/haptics/sounds.
  - Trigger panic wipe confirmation and verify destructive path.
- Android device:
  - Repeat start/join/send/receive/share flow.
  - Validate long-press message actions and Android action sheet.
  - Validate accessibility labels with TalkBack and touch target comfort.
- Push wake (if configured in the current environment):
  - App backgrounded, send message from peer, verify app wake/notification path is still functional.
