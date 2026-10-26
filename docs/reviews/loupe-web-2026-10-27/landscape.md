# Landscape (accessed 2026-10-27; claims sourced by research subagent; [S-summary] = from search summaries of official pages)

Studied: Signal (leader; no browser client; desktop linked via QR), SimpleX Chat (one-time link/QR, 4 steps to connected; since v6.4 can message before peer connects, links <80 chars — simplex.chat/blog/20250729…), Telegram Secret Chats (timer starts when displayed; key image compared in person; device-bound — telegram.org/faq#secret-chats), Session (no account, recovery password), Privnote/Wormhole (one-time web secret; Privnote confirm-to-open).

Best peer steps (start private chat with someone new + first message): SimpleX 4 steps; Signal ~3 + recipient accept, after phone registration + install. No studied E2EE messenger has a browser client → BRNR's zero-install web flow is a real opening (3–4 steps possible).

Keep: per-conversation safety number in 12×5-digit groups (Signal 2016 blog: digits, 5-groups, reduced false matches); verified state lapses on key change, manual approval to send after change (Signal [S-summary]); timer state always visible in header; honest "compare in person or over a channel you trust"; warn that an invite works for anyone who intercepts it until used (SimpleX guide); explicit confirm before irreversible destroy (Privnote).

Avoid: lock-icon-as-whole-trust-story; burying verification deep (Vaziripour et al., SOUPS 2017: only 14% found+completed ceremony unprompted, ~11 min; USEC 2018: Signal users unsure of purpose); audit-logo trust decoration; timers as bare duration lists w/o saying what happens/to whom; long-lived recovery secrets.

Frontier: message before peer arrives (SimpleX 6.4); short links; resettable code without changing identity (Signal usernames 2024); QR without identifiers, screenshot-safe; reproducible builds as honest trust claim.

Web capabilities: Web Share API (limited availability; fallback copy), Clipboard, local QR render (no scanning — BarcodeDetector not Baseline), Web Push only for installed PWAs on iOS 16.4+ (payload must not carry plaintext), Badging API (installed PWA), View Transitions, Popover API/invoker commands for menus, light-dark().

Openings: (1) verification as a step of joining (both are co-present on a channel right after passing the code); (2) zero-install open-link→talking; (3) expiry shown as material (ember→ash, true time-left); (4) honest not-audited copy in brand voice near the promise; (5) visible one-time code lifecycle (waiting/used/burned, "burn this code, make a new one"); (6) hold-to-burn panic wipe with keyboard path + reduced motion (proposal, no peer source).
