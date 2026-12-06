// Jest for the app's pure logic (audit F5, 2026-12-06). Scope is deliberately narrow:
// only unit tests under src/**/__tests__ run here — no component rendering, no native modules.
module.exports = {
  preset: 'jest-expo',
  testMatch: ['**/src/**/__tests__/**/*.test.ts', '**/src/**/__tests__/**/*.test.tsx'],
};
