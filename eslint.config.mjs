import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import playwright from "eslint-plugin-playwright";
import noUnhelpfulSingleLetterNames from "./tools/eslint-rules/no-unhelpful-single-letter-names.mjs";
import maxLogicLines from "./tools/eslint-rules/max-logic-lines.mjs";
import noGlobal from "./tools/eslint-rules/no-global.mjs";

// Repo-wide flat config, adapted from the-drug-app/oracle. Type-aware
// `strictTypeChecked` runs over the whole TS surface (src/ R3F app, server.ts,
// e2e/) — expect an initial backlog in existing app code; fix root causes rather
// than suppressing. Python is linted separately by ruff (see service/pyproject.toml).
const localPlugin = {
  rules: {
    "no-unhelpful-single-letter-names": noUnhelpfulSingleLetterNames,
    "max-logic-lines": maxLogicLines,
    "no-global": noGlobal,
  },
};

export default [
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "build/**",
      "out/**",
      "playwright-report/**",
      "test-results/**",
      "service/**", // Python — linted by ruff
      "model/**", // Python — linted by ruff
      "e2e/invariants/py/**", // Python
      "e2e/invariants/model/**", // Python
      "_sample_data/**",
      ".claude/**",
    ],
  },
  eslint.configs.recommended,
  // Type-aware linting. strictTypeChecked is the most aggressive preset and will
  // surface unsafe-any flows, floating promises, redundant conditions, etc.
  ...tseslint.configs.strictTypeChecked,

  // Base TypeScript config — type-aware, custom local rules.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { local: localPlugin },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],

      // Keep single-letter bindings out of business logic while allowing math
      // notation in geometry/vector/ecs/scene files and math-named functions.
      "local/no-unhelpful-single-letter-names": [
        "error",
        { ignoredNames: ["_"], mathNames: "abcdefghijklmnopqrstuvwxyz".split("") },
      ],
      "local/max-logic-lines": ["error", { max: 600, skipBlankLines: true, skipComments: true }],
      "local/no-global": "error",

      // Discourage escape hatches the loop-until-green skill treats as hard gates.
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression > TSUnknownKeyword",
          message:
            "Avoid `as unknown`. Type it explicitly. If genuinely unavoidable, suppress with a `-- reason`.",
        },
        {
          selector: "TSAsExpression > TSNeverKeyword",
          message:
            "Avoid `as never`. Fix the underlying type. If genuinely unavoidable, suppress with a `-- reason`.",
        },
      ],
    },
  },

  // Browser app (React + R3F).
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { react: reactPlugin, "react-hooks": reactHooksPlugin },
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        location: "readonly",
        history: "readonly",
        navigator: "readonly",
        console: "writable",
        localStorage: "writable",
        sessionStorage: "writable",
        setTimeout: "writable",
        clearTimeout: "writable",
        requestAnimationFrame: "readonly",
        cancelAnimationFrame: "readonly",
        fetch: "readonly",
        AbortController: "readonly",
      },
    },
    settings: { react: { version: "detect" } },
    rules: {
      "react/react-in-jsx-scope": "off", // React 19 automatic JSX runtime
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },

  // .tsx files get the same logic-line budget as the base.
  {
    files: ["**/*.tsx"],
    rules: {
      "local/max-logic-lines": ["error", { max: 600, skipBlankLines: true, skipComments: true }],
    },
  },

  // Type-heavy modules get a larger budget.
  {
    files: ["**/types.ts", "**/*Types.ts", "**/*.types.ts"],
    rules: {
      "local/max-logic-lines": ["error", { max: 900, skipBlankLines: true, skipComments: true }],
    },
  },

  // E2E specs: Playwright rules + a larger logic-line budget (mirrors oracle's
  // test carve-out). Tests describe behavior, so they run longer than product code.
  {
    ...playwright.configs["flat/recommended"],
    files: ["e2e/journeys/**/*.spec.ts"],
  },
  {
    files: ["e2e/**/*.ts"],
    rules: {
      "local/max-logic-lines": ["error", { max: 800, skipBlankLines: true, skipComments: true }],
    },
  },

  // Declaration shims may use triple-slash references.
  {
    files: ["**/*.d.ts"],
    rules: { "@typescript-eslint/triple-slash-reference": "off" },
  },

  // Plain JS/MJS/CJS (eslint config, tooling, custom rules) aren't part of the
  // TS project, so disable type-aware rules to avoid parser errors.
  {
    files: ["**/*.{js,jsx,cjs,mjs}"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: {
        console: "writable",
        process: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
      },
    },
  },

  // Require a description on every eslint-disable, and ban blanket disables.
  {
    plugins: { "@eslint-community/eslint-comments": eslintComments },
    rules: {
      "@eslint-community/eslint-comments/require-description": ["error", { ignore: [] }],
      "@eslint-community/eslint-comments/no-unlimited-disable": "error",
    },
  },
];
