/* global module, require */
/* eslint-disable @typescript-eslint/no-require-imports */
// Android: no cloud backup and no device-to-device transfer of app data (plan §8.3; Android 12+
// ignores allowBackup for D2D transfer, so dataExtractionRules must exclude everything too).
const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

const RULES = "brnr_data_extraction_rules";
const DOMAINS = ["root", "file", "database", "sharedpref", "external"];
const xml = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${DOMAINS.map((d) => `    <exclude domain="${d}" path="." />`).join("\n")}
  </cloud-backup>
  <device-transfer>
${DOMAINS.map((d) => `    <exclude domain="${d}" path="." />`).join("\n")}
  </device-transfer>
</data-extraction-rules>
`;

module.exports = function withNoDataExtraction(config) {
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application?.[0];
    if (app) {
      app.$["android:allowBackup"] = "false";
      app.$["android:fullBackupContent"] = "false";
      app.$["android:dataExtractionRules"] = `@xml/${RULES}`;
    }
    return c;
  });
  return withDangerousMod(config, [
    "android",
    async (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${RULES}.xml`), xml);
      return c;
    },
  ]);
};
