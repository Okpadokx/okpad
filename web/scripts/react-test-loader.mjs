/**
 * Test loader for components: "@/" paths, .tsx files, and the small React stand-in in
 * lib/__tests__/helpers/reactStub.ts. Modules named in `mocks` are answered by globalThis.__mocks.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = new URL("../", import.meta.url);
const stub = new URL("lib/__tests__/helpers/reactStub.ts", root).href;
let mocks = {};

export function initialize(data) {
  mocks = data?.mocks ?? {};
}

export async function resolve(specifier, context, next) {
  if (mocks[specifier]) return { url: "mock:" + specifier, shortCircuit: true, format: "module" };
  if (specifier === "react" || specifier === "react/jsx-runtime") return next(stub, context);
  if (specifier === "next/link" || specifier === "next/dynamic" || specifier === "next/navigation") return { url: "mock:" + specifier, shortCircuit: true, format: "module" };
  if (specifier === "next/server") return next("next/server.js", context);
  const base = specifier.startsWith("@/")
    ? new URL(specifier.slice(2), root)
    : /^\.\.?\//.test(specifier) && context.parentURL?.startsWith("file:")
      ? new URL(specifier, context.parentURL)
      : null;
  if (base) for (const end of ["", ".ts", ".tsx"]) if (/\.[cm]?[jt]sx?$/.test(base.pathname + end) && existsSync(fileURLToPath(base) + end)) return end === ".tsx" || base.pathname.endsWith(".tsx") ? { url: base.href + end, shortCircuit: true, format: "module" } : next(base.href + end, context);
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url === "mock:next/link") return { format: "module", shortCircuit: true, source: "export default 'a'" };
  if (url === "mock:next/dynamic") return { format: "module", shortCircuit: true, source: "export default () => 'dynamic'" };
  if (url === "mock:next/navigation") return { format: "module", shortCircuit: true, source: "export function usePathname(){return '/'} export function useRouter(){return { push(){}, replace(){}, prefetch(){} }} export function useSearchParams(){return new URLSearchParams()}" };
  if (url.startsWith("mock:")) {
    const name = url.slice(5);
    const source = mocks[name].map((key) => `export const ${key} = (...args) => globalThis.__mocks[${JSON.stringify(name)}].${key}(...args);`).join("\n");
    return { format: "module", shortCircuit: true, source };
  }
  if (!url.startsWith(root.href) || !/\.tsx?$/.test(url)) return next(url, context);
  const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
    fileName: url,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, verbatimModuleSyntax: false },
  });
  return { format: "module", shortCircuit: true, source: outputText };
}
