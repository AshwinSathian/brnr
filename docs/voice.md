# BRNR voice

BRNR is a burner chat: two people, one link, messages that burn out within a day. The copy
should sound like a friend who is good with locks, not a bank and not a meme account.

## How it sounds

- **Short and plain.** Second person, contractions, sentence case. Use the common word ("use",
  "send", "gone"), not the formal one.
- **Dry, a little irreverent.** One small joke or turn of phrase per screen at most, and only
  where nothing is at stake. Fire words (burn, ember, ash, spark, smoke) are the brand's
  vocabulary: use one when it fits, never stack them, never in two lines in a row.
- **Specific.** "Messages are gone after 24 hours" beats "messages are temporary". Numbers,
  times and what happens next are better than adjectives.
- **Calm when something is wrong.** Say what happened, then what the person can do. No blame,
  no "Oops!", no stacked exclamation marks (one per screen at most).
- **Buttons start with a verb** and stay at one to three words: "Start a chat", "Try again",
  "Copy link".

## Where jokes stop

Security and safety copy is plain first: identity-change warnings, safety numbers, reporting,
blocking, panic wipe, encryption status, privacy and legal text. A dry closing line is fine
after the facts; a pun is not.

## Never claim more than is true

- Say "end-to-end encrypted". Do not say unhackable, military-grade, 100% secure, or that nobody
  can ever read anything.
- BRNR's encryption has **not been independently audited**. Do not imply that it has.
- The server keeps encrypted messages for at most 24 hours (sooner for shorter chat timers) and
  never sees plaintext. It does see metadata such as when you connect.
- Nothing is kept on the device "for later" unless it really is.

## Words

| Use | Avoid |
| --- | --- |
| chat, link, message | conversation room, session token |
| link (what they send and open to join) | code (it can't join on its own; it only checks the link) |
| gone, burned, expired | deleted permanently, purged |
| safety number | fingerprint, hash |
| they / them (the other person) | your contact, user, peer, participant |
| "Couldn't…" plus what to do | "An error occurred" |
| offline, can't reach BRNR | network error, ECONNREFUSED |

## Patterns in the app

- **One status sentence.** The chat header says one thing at a time: "Waiting for them to
  join", "Encrypted", "They left this chat", "Reconnecting…". Brief blips aren't said at all.
- **Times as people say them.** "Ends in 23 h", "Burns at 7:25 AM", "Burns tomorrow at
  7:25 AM". Relative for the countdown, the clock time for when something happens.
- **Dead ends name the way out.** A screen that can't go on says why in one line and offers one
  action: "This chat already has two people, or it has ended." then Start a new chat.
- **Events are log lines, not toasts.** Leaving, joining and verifying are short timestamped
  lines in the chat ("They left the chat", "You verified their safety number").
- **Confirm once, plainly.** A destructive dialog asks a question ("Leave this chat?"), says
  the consequence in one sentence, and puts the safe choice first ("Stay").

## Before shipping copy

Read it aloud. If a line only restates the one before it, cut it. If it would fit any app,
make it about BRNR or cut it. If it promises something the code does not do, fix the copy.
