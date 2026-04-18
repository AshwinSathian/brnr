# BRNR — App Store Submission Checklist

## Step 1 — App Store Connect Setup (manual, one-time)

- [ ] Sign in at https://appstoreconnect.apple.com
- [ ] Create a new app: **Apps → + → New App**
  - Platform: iOS
  - Name: BRNR
  - Primary language: English (U.S.)
  - Bundle ID: `com.brnr.mobile`
  - SKU: `brnr-mobile` (or any unique string)
- [ ] Note the **Apple ID (numeric App ID)** — you'll need it for eas.json

---

## Step 2 — Fill In Listing (use docs/appstore-listing.md)

- [ ] Name: `BRNR`
- [ ] Subtitle: `Private chats that disappear`
- [ ] Description: copy from [appstore-listing.md](appstore-listing.md)
- [ ] Keywords: copy from [appstore-listing.md](appstore-listing.md)
- [ ] Promotional text: copy from [appstore-listing.md](appstore-listing.md)
- [ ] Support URL: `mailto:ashwinsathyan19@gmail.com`
- [ ] Copyright: `2025 Ashwin Sathian`
- [ ] Age rating: answer all "None/No" → results in **4+**

---

## Step 3 — Privacy Policy

- [ ] Host the text from [privacy-policy.md](privacy-policy.md) at a public URL
  - Simplest option: create a GitHub Gist or a GitHub Pages page
  - Paste the URL in App Store Connect → App Privacy → Privacy Policy URL
- [ ] Answer App Privacy questionnaire in App Store Connect:
  - Data collected: **None** (select "We do not collect data from this app")

---

## Step 4 — Screenshots

Required device frames (no device chrome needed, just the correct pixel dimensions):

| Device | Resolution |
|--------|-----------|
| iPhone 16 Pro Max (6.7") | 1320 × 2868 px |
| iPhone 8 Plus (5.5") | 1242 × 2208 px |
| iPad Pro 13" (if supportsTablet) | 2048 × 2732 px |

**Suggested screens to capture:**
1. Start screen (create / join chat)
2. Onboarding / "How BRNR works"
3. Active chat (messages visible)
4. Panic wipe confirmation sheet
5. Settings sheet

Capture on a physical device or simulator. Save as PNG.

---

## Step 5 — Export Compliance

- [ ] In App Store Connect → App Information → Export Compliance, answer per [export-compliance.md](export-compliance.md)
- [ ] File annual self-classification report with BIS (see export-compliance.md for details)

---

## Step 6 — EAS Credentials Setup

### Get your Apple Team ID
1. Go to https://developer.apple.com/account → Membership Details
2. Copy the **Team ID** (format: `XXXXXXXXXX`)
3. Update `eas.json` → `submit.production.ios.appleTeamId`

### Get the App Store Connect numeric App ID
1. In App Store Connect → your BRNR app → App Information
2. Copy the **Apple ID** (a numeric string, e.g. `1234567890`)
3. Update `eas.json` → `submit.production.ios.ascAppId`

### Create an App Store Connect API Key (recommended over Apple ID password)
1. App Store Connect → Users & Access → Integrations → App Store Connect API
2. Click **+** → Role: **App Manager** → Generate
3. Download the `.p8` key file (only downloadable once — save it!)
4. Note the **Key ID** and **Issuer ID**
5. Add to EAS credentials:
   ```bash
   cd brnr-mobile
   npx eas credentials
   # Choose iOS → Production → App Store Connect API Key → Add new
   ```

---

## Step 7 — Build

```bash
cd brnr-mobile
npx eas build --platform ios --profile production
```

This triggers a cloud build on EAS. Takes ~15 minutes. Monitor at https://expo.dev

---

## Step 8 — Submit

Once the build is complete:

```bash
cd brnr-mobile
npx eas submit --platform ios --profile production --latest
```

EAS will upload the `.ipa` to App Store Connect as a new build.

---

## Step 9 — Final Steps in App Store Connect

- [ ] Select the uploaded build under the version
- [ ] Fill in "What's New" (for v1.0 — initial release, leave blank or write "Initial release")
- [ ] Submit for Review
- [ ] Answer any final compliance or content questions during submission

---

## Expected Timeline

- Build: ~15 min (EAS cloud)
- App Review: 1–3 business days (Apple SLA)
- Expedited review available if needed: https://developer.apple.com/contact/app-store/?topic=expedite
