const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

const networkPolicy = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false"/>
  <domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain><domain includeSubdomains="false">localhost</domain></domain-config>
</network-security-config>
`;

module.exports = config => {
  withAndroidManifest(config, mod => {
    mod.modResults.manifest.application[0].$['android:networkSecurityConfig'] = '@xml/helper_network_security';
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const folder = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'helper_network_security.xml'), networkPolicy);
    // Metro can run on a developer's LAN address during a debug build.
    for (const variant of ['debug', 'debugOptimized']) {
      const debugFolder = path.join(mod.modRequest.platformProjectRoot, 'app/src', variant, 'res/xml');
      await fs.mkdir(debugFolder, { recursive: true });
      await fs.writeFile(path.join(debugFolder, 'helper_network_security.xml'),
        '<network-security-config><base-config cleartextTrafficPermitted="true"/></network-security-config>\n');
    }
    return mod;
  }]);
};
