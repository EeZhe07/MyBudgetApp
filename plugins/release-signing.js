const { withAppBuildGradle } = require('expo/config-plugins');

// Signs release builds of the real app with your own key instead of React Native's public debug key.
// The key is read when Gradle runs, from these environment variables (GitHub secrets in CI):
//   MYBUDGET_KEYSTORE           path to the .jks file
//   MYBUDGET_KEYSTORE_PASSWORD  its password
//   MYBUDGET_KEY_ALIAS          the key's alias
//   MYBUDGET_KEY_PASSWORD       the key's password
// Without them a release build of the real app fails, so it can never ship with the debug key.
// MYBUDGET_UNSIGNED=1 builds an unsigned release APK instead, with no key at all: the release
// workflow builds that way and signs the APK in a separate job, so Gradle and the npm packages
// it runs never see the key or its passwords.
// Test builds (package ending in .test) keep the debug key for testing on a laptop.

const releaseConfig = `
        release {
            def keystore = System.getenv('MYBUDGET_KEYSTORE')
            if (keystore) {
                storeFile file(keystore)
                storePassword System.getenv('MYBUDGET_KEYSTORE_PASSWORD')
                keyAlias System.getenv('MYBUDGET_KEY_ALIAS')
                keyPassword System.getenv('MYBUDGET_KEY_PASSWORD')
            }
        }`;

const missingKeyCheck = `
// Added by plugins/release-signing.js: a release build of the real app needs the release key.
gradle.taskGraph.whenReady { graph ->
    def release = graph.allTasks.any { it.project == project && it.name.toLowerCase().contains('release') &&
        (it.name.startsWith('assemble') || it.name.startsWith('bundle') || it.name.startsWith('package')) }
    if (release && !System.getenv('MYBUDGET_KEYSTORE') && System.getenv('MYBUDGET_UNSIGNED') != '1') {
        throw new GradleException('Release builds of MyBudgetApp need the release key. ' +
            'Set MYBUDGET_KEYSTORE, MYBUDGET_KEYSTORE_PASSWORD, MYBUDGET_KEY_ALIAS and MYBUDGET_KEY_PASSWORD, ' +
            'or build the test app with MYBUDGETAPP_TEST_BUILD=1.')
    }
}
`;

function applySigning(gradle) {
  if (gradle.includes('MYBUDGET_KEYSTORE')) return gradle;
  const signing = gradle.indexOf('signingConfigs {');
  if (signing < 0) throw new Error('release-signing: signingConfigs block not found in app/build.gradle');
  let result = gradle.slice(0, signing + 'signingConfigs {'.length) + releaseConfig + gradle.slice(signing + 'signingConfigs {'.length);

  const buildTypes = result.indexOf('buildTypes {');
  const release = result.indexOf('release {', buildTypes);
  const debugKey = result.indexOf('signingConfig signingConfigs.debug', release);
  if (buildTypes < 0 || release < 0 || debugKey < 0) {
    throw new Error('release-signing: release build type not found in app/build.gradle');
  }
  result = result.slice(0, debugKey) +
    "signingConfig(System.getenv('MYBUDGET_UNSIGNED') == '1' ? null : signingConfigs.release)" +
    result.slice(debugKey + 'signingConfig signingConfigs.debug'.length);
  // The template's "use your own keystore" reminder no longer applies.
  result = result.replace(/[ \t]*\/\/ Caution! In production, you need to generate your own keystore file\.\r?\n[ \t]*\/\/ see https:\/\/reactnative\.dev\/docs\/signed-apk-android\.\r?\n/, '');
  return result + missingKeyCheck;
}

module.exports = config => {
  if (String(config.android?.package ?? '').endsWith('.test')) return config;
  return withAppBuildGradle(config, mod => {
    mod.modResults.contents = applySigning(mod.modResults.contents);
    return mod;
  });
};

module.exports.applySigning = applySigning;
