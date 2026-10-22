# BRNR Privacy Policy

**Last updated: April 18, 2025**

BRNR ("the app", "we", "our") is a private, end-to-end encrypted ephemeral messaging application developed by Ashwin Sathian.

---

## 1. Information We Collect

**We collect no personal information.**

BRNR does not require an account, email address, phone number, or any identifying information to use. We do not collect, store, or transmit personal data.

### Session data
When you start or join a chat, a temporary session is created on our relay server solely to route encrypted messages between participants. This session:
- Contains only encrypted message payloads — the server cannot read message content
- Is deleted automatically when all participants leave the session
- Is never written to a persistent database

### Device data
BRNR does not collect device identifiers, usage analytics, crash reports, or diagnostic data.

---

## 2. Encryption

All messages are end-to-end encrypted using:
- **X25519** for key exchange (Elliptic Curve Diffie-Hellman)
- **XSalsa20-Poly1305** for authenticated encryption

Session keys are generated fresh on-device for every chat. The server relays ciphertext only and has no access to plaintext at any time.

---

## 3. Notifications

BRNR may request permission to send push notifications. Notifications are used only to alert you when another participant joins your chat session. Notification tokens are stored only for the duration of the active session and deleted when the session ends.

If you decline notification permission, BRNR functions normally — you will not receive join alerts.

---

## 4. Data Retention

BRNR retains no user data after a session ends. There are no accounts, no message archives, and no logs tied to identifiable users.

---

## 5. Third-Party Services

BRNR does not integrate with any third-party analytics, advertising, or tracking SDKs.

The app performs all message encryption on the device, using third-party cryptography libraries. No private key ever leaves the device.

---

## 6. Children's Privacy

BRNR does not knowingly collect data from children under 13. Because no data is collected from any user, there is nothing to collect from minors.

---

## 7. Changes to This Policy

If this policy changes materially, the updated policy will be published at the same URL with an updated "Last updated" date.

---

## 8. Contact

For questions about this privacy policy, contact:

**Ashwin Sathian**
ashwinsathyan19@gmail.com

---

*This policy applies to the BRNR iOS and Android applications.*
