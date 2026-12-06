const expoConfig = require('eslint-config-expo/flat');

module.exports = [
  ...expoConfig,
  {
    // .claude/** is vendored third-party skill tooling, not app code — linting it made
    // `npm run lint` fail on a fresh clone (found by the audit D2 CI work, 2026-12-06).
    ignores: ['.expo/**', 'android/**', 'coverage/**', 'dist/**', '.claude/**'],
  },
];
