// ESLint flat config for the API (CommonJS on Node 22). CI runs it with
// ESLint's recommended rules; see .github/workflows/ob-ci.yml.
const js = require("@eslint/js");
const globals = require("globals");

module.exports = [
  { ignores: ["node_modules/**", "demo/**"] },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: { sourceType: "commonjs", ecmaVersion: 2023, globals: { ...globals.node } },
    rules: { "no-unused-vars": ["warn", { argsIgnorePattern: "^_", caughtErrors: "none" }] },
  },
];
