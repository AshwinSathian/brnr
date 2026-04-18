# BRNR — Export Compliance

## Summary

BRNR uses end-to-end encryption (TweetNaCl: X25519 + XSalsa20-Poly1305).  
`ITSAppUsesNonExemptEncryption` is set to `true` in Info.plist and app.json.

This means you must answer the encryption export compliance questions in App Store Connect **before** the app can be reviewed.

---

## App Store Connect — Encryption Answers

When prompted under **App Information > Export Compliance**, answer:

1. **Does your app use encryption?** → **Yes**
2. **Is your app exempt from export compliance?** → **No**
3. **Does your app implement any encryption algorithms that are not in the iOS or macOS operating system?** → **Yes** (TweetNaCl implements its own X25519/XSalsa20 — it does not rely solely on Apple's CryptoKit/CommonCrypto)
4. **Does your app implement standard encryption algorithms instead of, or in addition to, using or accessing the encryption within Apple's operating system?** → **Yes**
5. **Is your app a mass market product with encryption that does not exceed 64-bit key length?** → **No** (uses 256-bit keys)

### Qualifying for License Exception ENC (740.17(b)(1))

BRNR qualifies as "mass market" encryption software under **EAR License Exception ENC 740.17(b)(1)** because:
- Encryption is used solely to protect private communications between end users
- It is not a "network infrastructure" product
- The encryption algorithms are publicly available (TweetNaCl is open-source / public domain)
- The app is not for use by government end-users in restricted countries

**You do not need a formal CCATS filing to ship under this exception**, but you must:
1. Send an annual self-classification report to the US Bureau of Industry and Security (BIS) and NSA
2. Answer the compliance questions honestly in App Store Connect

### Annual Self-Classification Report

File once per year at: https://bis.doc.gov/index.php/licensing/simplified-network-application-re-export-tool-snap-r

**Report details:**
- Product: BRNR — iOS/Android messaging app
- Encryption used: X25519 (key exchange), XSalsa20-Poly1305 (authenticated symmetric encryption) via TweetNaCl
- Key length: 256-bit (Curve25519 / XSalsa20)
- Purpose: End-to-end encryption of user messages
- ECCN: 5D992 (mass market encryption software, License Exception ENC)
- Recipient: US public, no country restrictions intended

---

## Info.plist Status

`ITSAppUsesNonExemptEncryption = true` is already set in:
- `brnr-mobile/ios/BRNR/Info.plist`
- `brnr-mobile/app.json` under `expo.ios.infoPlist`

No code changes needed.
