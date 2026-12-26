// Flat ESLint config. Type-aware rules catch the class of bugs that matter most
// here: unhandled cases in a switch over intents, decision routes or payment
// statuses, and floating promises in the action layer.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

/** Forbids files matching `files` from importing any of the given src layers. */
function boundary(files, forbiddenLayers, message) {
  return {
    files: [files],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: `/(${forbiddenLayers.join("|")})/`, message }] },
      ],
    },
  };
}

export default tseslint.config(
  { ignores: ["node_modules", "coverage", "apps/web/dist"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.js"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
    },
  },
  // ---------------------------------------------------------------------------
  // Architecture boundaries (ports and adapters), enforced by the linter.
  // The dependency rule: core <- ports <- application <- adapters <- composition.
  // The core, where every safety decision lives, depends on nothing else.
  // ---------------------------------------------------------------------------
  boundary(
    "src/core/**/*.ts",
    ["ports", "application", "adapters", "composition"],
    "The core is pure, deterministic logic: it must not depend on ports, use cases or adapters.",
  ),
  boundary(
    "src/ports/**/*.ts",
    ["application", "adapters", "composition"],
    "Ports are interfaces: they may only reference core types.",
  ),
  boundary(
    "src/application/**/*.ts",
    ["adapters", "composition"],
    "Use cases talk to the world through ports, never through concrete adapters.",
  ),
  boundary(
    "src/adapters/**/*.ts",
    ["application", "composition"],
    "Adapters implement ports; they must not depend on use cases or the composition root.",
  ),
  {
    // Tests assert on values they just created; non-null assertions keep them readable.
    files: ["tests/**/*.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    files: ["eslint.config.js"],
    ...tseslint.configs.disableTypeChecked,
  },
);
