// ESLint flat config (Next.js 15). `next lint` is deprecated, so CI runs
// `npm run lint` (plain eslint) with Next's core-web-vitals and TypeScript rules.
import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

export default [
  { ignores: [".next/**", "node_modules/**", "vendor/**", "out/**", "public/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];
