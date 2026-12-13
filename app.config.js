// Release builds take their version from the git tag: the release workflow sets
// MYBUDGET_VERSION=1.2.3 for tag v1.2.3. Android's versionCode must grow with every
// update, so it is derived from the version: 1.2.3 -> 10203.
function versionFromEnv(config) {
  const version = process.env.MYBUDGET_VERSION;
  if (!version) return config;
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`MYBUDGET_VERSION must look like 1.2.3, got "${version}"`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (minor > 99 || patch > 99) throw new Error('MYBUDGET_VERSION minor and patch must be 0-99');
  return {
    ...config,
    version,
    android: { ...config.android, versionCode: major * 10000 + minor * 100 + patch },
  };
}

function testBuild(config) {
  if (process.env.MYBUDGETAPP_TEST_BUILD !== '1') return config;

  const scheme = 'mybudgetapp-test';
  return {
    ...config,
    name: 'MyBudgetApp',
    scheme,
    android: {
      ...config.android,
      package: 'com.shingyeeang.mybudgetapp.test',
      scheme,
      intentFilters: config.android.intentFilters.map(filter => ({
        ...filter,
        data: filter.data.map(data => ({ ...data, scheme })),
      })),
    },
  };
}

module.exports = ({ config }) => testBuild(versionFromEnv(config));
module.exports.versionFromEnv = versionFromEnv;
