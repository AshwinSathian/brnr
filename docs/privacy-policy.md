# BRNR Privacy Policy

**Last updated: December 6, 2026**

BRNR ("the app", "we", "our") is a private, end-to-end encrypted ephemeral messaging application developed by Ashwin Sathian.

---

## 1. Information We Collect

BRNR does not require an account, email address or phone number.

### What the server handles
BRNR's server runs on Cloudflare Workers and Durable Objects. It sees when you connect, which chat you're in, when messages are sent and roughly how long they are, when you're online or typing, read receipts if they're on, and which messages are view once. It passes the typing, online and read signals on without storing them. It uses your IP address only to count requests for rate limits, and never saves it (Cloudflare's rate limiter holds the count for about a minute). Its request logging is off. Cloudflare's network handles every connection, and BRNR doesn't control what that network records.

### What the server stores
- Your messages, end-to-end encrypted. The server can't read them. They are hidden when they burn (at most 24 hours after they're sent, sooner on a shorter timer), deleted within the hour after that, and deleted when the chat ends.
- Your nickname, if you set one. It is sent as an end-to-end encrypted message and kept like one.
- Public keys, a hash of each seat's secret, random ids and times, so the two seats can rejoin the chat.
- After a chat ends, a small record (when it started, its timer, how it ended and by whom, plus each seat's random id and public key) until 24 hours after the chat was due to end: at most 2 days after it started.
- Reports. If either person reports messages, the report holds those messages, readable, and the chat's code. It is sealed to a key that only BRNR's reviewer holds, and kept up to 31 days.

Cloudflare keeps a 30-day recovery history of this storage, so anything deleted can stay in that history for up to 30 days more, in the same form: messages encrypted, reports sealed.

### Device data
BRNR does not collect device identifiers, usage analytics, crash reports, or diagnostic data.

---

## 2. Encryption

All messages are end-to-end encrypted with BRNR's library, brnr-e2ee:
- **X25519** and **ML-KEM-1024** for the handshake that sets up each chat
- **ChaCha20-Poly1305** in a Double Ratchet for each message

Keys are generated fresh on the device for every chat. The server stores ciphertext only and has no access to plaintext, except in a report that a participant chooses to send.

---

## 3. Notifications

BRNR's server sends no push notifications and stores no push tokens. If the app asks for notification permission and you decline, BRNR works normally.

---

## 4. Data Retention

BRNR has no accounts and no message archives. What the server stores, and for how long, is listed in section 1. Apart from sealed reports (up to 31 days) and Cloudflare's 30-day recovery history, nothing it stores lasts more than 2 days after the chat started.

---

## 5. Third-Party Services

BRNR does not integrate with any third-party analytics, advertising, or tracking SDKs.

The app performs all message encryption on the device, using third-party cryptography libraries. No private key ever leaves the device.

### Cloudflare Turnstile
When you start a new chat, the page runs Cloudflare Turnstile, a check that a person, not a script, is starting it. Turnstile loads from challenges.cloudflare.com, and Cloudflare processes signals from your browser under its [Turnstile Privacy Addendum](https://www.cloudflare.com/turnstile-privacy-policy/). BRNR's server sends Cloudflare the check's one-time token, not your IP address, uses the answer to decide whether to start the chat, and does not save it. Joining a chat does not run Turnstile.

---

## 6. Children's Privacy

BRNR does not knowingly collect data from children under 13.

---

## 7. Changes to This Policy

If this policy changes materially, the updated policy will be published at the same URL with an updated "Last updated" date.

---

## 8. Contact

For questions about this privacy policy, contact:

**Ashwin Sathian**
ashwinsathyan19@gmail.com

---

*This policy applies to the BRNR web app at chat.brnr.ashwinsathian.com and the site at brnr.ashwinsathian.com.*
