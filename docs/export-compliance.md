# BRNR export compliance

This is the owner's working record, not legal advice. The basis below was accepted by the owner on 2026-10-21 (plan decision O4).

## Summary

BRNR uses end-to-end encryption implemented in third-party JavaScript libraries, not in the operating system. `ITSAppUsesNonExemptEncryption` is `true` in `brnr-mobile/ios/BRNR/Info.plist` and in `brnr-mobile/app.json` (`expo.ios.infoPlist`), so the export-compliance questions in App Store Connect must be answered before review.

## Cryptography in the app

| Purpose | Primitive | Key size |
| --- | --- | --- |
| Key agreement | X25519 (RFC 7748), X3DH | 256-bit |
| Signatures on device keys | Ed25519 (RFC 8032) | 256-bit |
| Message encryption | XChaCha20-Poly1305 (draft-irtf-cfrg-xchacha-03), Double Ratchet | 256-bit |
| Session-file encryption (mobile) | XChaCha20-Poly1305 | 256-bit |
| Key derivation | HKDF-SHA256 (RFC 5869), HMAC-SHA256 (RFC 2104) | 256-bit |
| Safety numbers | iterated SHA-512 fingerprint | n/a |

The primitives come from `@noble/curves`, `@noble/ciphers` and `@noble/hashes`, through the
`brnr-e2ee` library. Nothing else in the app uses encryption beyond the TLS provided
by the operating system.

The table describes the mobile app (`brnr-e2ee` 1.1.0). Web and the API now use `brnr-e2ee` 2.0, which replaces X3DH and the Ed25519 signatures with a hybrid X25519 + ML-KEM-1024 (FIPS 203) handshake from `@noble/post-quantum`, and encrypt messages with ChaCha20-Poly1305 (RFC 8439); mobile moves to it in its own migration.

All of it protects the content of messages between the two people in a chat.

## App Store Connect answers

Under **App Information > Export Compliance**:

1. **Does your app use encryption?** Yes.
2. **Is your app exempt from export compliance?** No.
3. **Does your app implement any encryption algorithms that are not in the iOS or macOS operating system?** Yes. The algorithms above are implemented in bundled libraries, not Apple's CryptoKit or CommonCrypto.
4. **Does your app implement standard encryption algorithms instead of, or in addition to, using or accessing the encryption within Apple's operating system?** Yes. Every algorithm above is a published standard; none is proprietary.
5. **Is your app a mass market product with encryption that does not exceed 64-bit key length?** No (256-bit keys).

## Basis: mass-market encryption, License Exception ENC 740.17(b)(1)

BRNR is distributed as mass-market encryption software:

- it is sold or given away to the general public through app stores and the web, without restriction;
- the user cannot change the cryptographic functionality;
- encryption protects only the content of the users' own communications;
- it is not network infrastructure and is not designed for government end users.

The algorithms are published standards. The fact that BRNR's source code is no longer public does not change this basis, which never depended on the source being open.

A formal CCATS filing is not needed under this exception. Two obligations remain:

1. Send the annual self-classification report to BIS and the NSA ENC Encryption Request Coordinator.
2. Answer the App Store Connect questions above accurately.

## Annual self-classification report

Filed once a year (by 1 February, covering the previous calendar year) by email to `crypt-supp8@bis.doc.gov` and `enc@nsa.gov`, in the CSV format of Supplement No. 8 to Part 742.

- Product: BRNR, iOS, Android and web messaging app
- Authorization type: MMKT
- ECCN: 5D992.c
- Encryption: as in the table above
- Purpose: end-to-end encryption of user messages
