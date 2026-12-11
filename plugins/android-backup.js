const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

// Android Auto Backup copies the app's data (budget database, settings, goal pictures) to the
// user's Google account and restores it on reinstall or a new phone. The ILMU key in
// SecureStore is left out: it is encrypted with a key that never leaves this phone, so a
// restored copy could not be read. Capture state lives in noBackupFilesDir and is never copied.
const excluded = `    <exclude domain="sharedpref" path="SecureStore.xml"/>
    <exclude domain="sharedpref" path="SecureStore"/>
`;
const legacyRules = `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
${excluded}</full-backup-content>
`;
const extractionRules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${excluded}  </cloud-backup>
  <device-transfer>
${excluded}  </device-transfer>
</data-extraction-rules>
`;

module.exports = config => {
  withAndroidManifest(config, mod => {
    const application = mod.modResults.manifest.application[0].$;
    application['android:allowBackup'] = 'true';
    application['android:fullBackupContent'] = '@xml/budget_backup_rules';
    application['android:dataExtractionRules'] = '@xml/budget_data_extraction_rules';
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const folder = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'budget_backup_rules.xml'), legacyRules);
    await fs.writeFile(path.join(folder, 'budget_data_extraction_rules.xml'), extractionRules);
    return mod;
  }]);
};
