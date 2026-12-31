/**
 * Reads the site's source and lists every sentence a visitor can see.
 * Used by the translation test, by check.mjs and by wrap.mjs. Never part of the site itself.
 *
 * Three ways for text to reach the page:
 *   <T>Read the <a href="/docs">docs</a></T>      key: Read the <0>docs</0>
 *   t("Copy address"), t`Buy ${symbol}`           key: Buy {0}
 *   plain strings in constants and in lib/, shown through tx(...)
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

export const WEB = fileURLToPath(new URL("../../", import.meta.url));

const ENTITIES = { apos: "'", quot: '"', amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", middot: "·", rarr: "→", larr: "←", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", times: "×" };

export function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (whole, name) => {
    if (name[0] === "#") return String.fromCodePoint(name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
    if (!(name in ENTITIES)) throw new Error("Add " + whole + " to ENTITIES in scripts/i18n/source.mjs");
    return ENTITIES[name];
  });
}

/** What React gets for a piece of text between tags. */
export function jsxTextValue(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  const out = [];
  lines.forEach((line, i) => {
    let text = line.replace(/\t/g, " ");
    if (i > 0) text = text.replace(/^ +/, "");
    if (i < lines.length - 1) text = text.replace(/ +$/, "");
    if (text) out.push(text);
  });
  return decodeEntities(out.join(" "));
}

export const tidy = (text) => text.replace(/\s+/g, " ").trim();
export const hasLetters = (text) => /[A-Za-z]{2}/.test(text);

export function unparen(node) {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node)) node = node.expression;
  return node;
}

export function isText(node) {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

/** All values of an expression made only of plain strings: "a", or cond ? "a" : "b". Null when it is anything else. */
export function literalChoices(node) {
  node = unparen(node);
  if (isText(node)) return [node.text];
  if (ts.isConditionalExpression(node)) {
    const a = literalChoices(node.whenTrue);
    const b = literalChoices(node.whenFalse);
    return a && b ? [...new Set([...a, ...b])] : null;
  }
  return null;
}

/** The pieces of "a" + x + `b ${y}`, or null when the expression is not text put together like that. */
export function concatParts(node) {
  node = unparen(node);
  if (isText(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.flatMap((s) => [s.expression, s.literal.text])];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = concatParts(node.left);
    const b = concatParts(node.right);
    if (!a && !b) return null;
    return [...(a ?? [node.left]), ...(b ?? [node.right])];
  }
  return null;
}

/** Keys for text pieces. Plain choices such as (n === 1 ? "" : "s") give one key each; everything else is {0}, {1}. */
export function keysFromParts(parts) {
  let keys = [""];
  let n = 0;
  for (const part of parts) {
    if (typeof part === "string") {
      keys = keys.map((k) => k + part);
      continue;
    }
    const inner = ts.isCallExpression(part) && part.expression.getText() === "lit" ? part.arguments[0] : part;
    const choices = literalChoices(inner);
    if (choices) keys = keys.flatMap((k) => choices.map((c) => k + c));
    else {
      const nested = nestedChoices(inner);
      if (nested) keys = keys.flatMap((k) => nested.map((c) => k + c));
      else {
        keys = keys.map((k) => k + "{" + n + "}");
        n += 1;
      }
    }
  }
  return [...new Set(keys)].map(renumber);
}

/** (tax > 0 ? ` and ${tax}% tax` : "") inside a longer sentence. */
function nestedChoices(node) {
  node = unparen(node);
  if (!ts.isConditionalExpression(node)) return null;
  const a = concatParts(node.whenTrue) ?? null;
  const b = concatParts(node.whenFalse) ?? null;
  const side = (parts, other) => parts ?? (nestedChoices(other) ? null : null);
  const left = side(a, node.whenTrue) ? keysFromParts(a) : nestedChoices(node.whenTrue);
  const right = side(b, node.whenFalse) ? keysFromParts(b) : nestedChoices(node.whenFalse);
  return left && right ? [...left, ...right] : null;
}

function renumber(key) {
  let n = 0;
  return key.replace(/\{\d+\}/g, () => "{" + n++ + "}");
}

export const isTagT = (node) => (ts.isJsxElement(node) ? node.openingElement.tagName.getText() === "T" : false);

/** Keys of one <T>...</T>. `problem` is called for anything the running site could not turn into the same key. */
export function keysFromT(element, problem) {
  let keys = [""];
  let vars = 0;
  let tags = 0;
  const add = (text) => (keys = keys.map((k) => k + text));
  const walk = (children) => {
    for (const child of children) {
      if (ts.isJsxText(child)) add(jsxTextValue(child.text));
      else if (ts.isJsxExpression(child)) {
        if (!child.expression) continue;
        const e = unparen(child.expression);
        const choices = literalChoices(e);
        if (choices) keys = keys.flatMap((k) => choices.map((c) => k + c));
        else if (ts.isCallExpression(e) && e.expression.getText() === "v") add("{" + vars++ + "}");
        else if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) walk([e]);
        else problem(child, "a value inside <T> needs v(...)");
      } else if (ts.isJsxSelfClosingElement(child)) add("<" + tags++ + "/>");
      else if (ts.isJsxElement(child)) {
        const tag = tags++;
        const before = keys;
        keys = [""];
        walk(child.children);
        const inner = keys;
        keys = before.flatMap((k) => inner.map((i) => k + (i ? "<" + tag + ">" + i + "</" + tag + ">" : "<" + tag + "/>")));
      } else problem(child, "a fragment inside <T> has no place in the key");
    }
  };
  walk(element.children);
  return keys.map(tidy).filter(Boolean);
}

/** Attributes that never hold words for a visitor. */
const SILENT_ATTRIBUTES = /^(className|id|key|href|src|type|role|rel|target|style|fill|stroke.*|d|viewBox|transform|points?|accept|autoComplete|autoCapitalize|autoCorrect|inputMode|htmlFor|name|scope|data-.*|aria-(hidden|labelledby|describedby|controls|live|atomic|haspopup|current|expanded|invalid|busy|pressed|modal|sort)|referrerPolicy|loading|decoding|fetchPriority|preserveAspectRatio|shapeRendering|vectorEffect|textAnchor|fontFamily|fontWeight|testId|language|code|stopColor|crossOrigin|lang|hrefLang|tone|pattern|enterKeyHint|sizes|method|layout|side|sort|dateTime|suppressHydrationWarning|focusable|fillRule|xmlns|nonce|k|dangerouslySetInnerHTML|appId|text)$/;

const BRAND_WORDS = /\b(OKPad|OKB|OKX|X Layer|Uniswap|USDT0|USDC|GitHub|Telegram|LpLocker|Discord|OKLink|Privy|Vercel|MetaMask|SDK|CLI|MCP|API|ABI|JSON|TypeScript|bash|RPC|WOKB|V[0-9.]+|https?:\/\/\S*)\b/g;

/** Words a visitor would read, and not a class list, an address, a brand or a code name. */
export function looksLikeText(text) {
  const plain = tidy(text.replace(/\{\d+\}/g, " "));
  if (!/[A-Za-z]{2}/.test(plain)) return false;
  const rest = plain.replace(BRAND_WORDS, " ");
  if (!/[A-Za-z]{2}/.test(rest)) return false;
  if (/^(https?:|ipfs:|data:|mailto:|0x|\/|#|\.|@|--|function |\()/.test(plain)) return false;
  if (/[{};=<>]|=>|\\|\|\|/.test(plain) && !/[.!?…]$/.test(plain)) return false;
  const words = plain.split(" ");
  if (words.length === 1) return /^[A-Z][a-z]+([’'-][a-z]+)?(\.\.\.|[….!?:])?$/.test(plain);
  // Class lists: no capital, no full stop, and pieces such as text-ink, md:flex or w-full.
  if (words.some((w) => /^!?-?[a-z]+(-[a-z0-9[\]./%#]+)+$|^[a-z-]+:[a-z[!-]|^\[/.test(w)) && !/^[A-Z]/.test(plain) && !/[.!?…]$/.test(plain)) return false;
  return words.filter((w) => /^[("“']?[A-Za-z][a-z’'-]+[)."”',;:!?…]*$/.test(w)).length >= 1 && /[a-z]{2}/.test(plain);
}

/** The same for text that certainly sits on the page, where one small word such as "vol" counts too. */
export function showsText(text) {
  const words = tidy(text.replace(/\{\d+\}/g, " "));
  return looksLikeText(words) || (/^[a-z,.·:()\s]*[a-z]{3,}[a-z,.·:()\s]*$/.test(words) && !/^(gwei|none|auto|xyz)$/i.test(words)) || (words.includes(" ") && looksLikeText("A " + words));
}

function comparedOrNamed(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InKeyword].includes(p.operatorToken.kind)) return true;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isExternalModuleReference(p) || ts.isCaseClause(p) || ts.isElementAccessExpression(p)) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p)) && p.name === node) return true;
  if (ts.isCallExpression(p)) {
    const name = p.expression.getText();
    if (/(^|\.)(includes|startsWith|endsWith|indexOf|get|set|has|append|getItem|setItem|removeItem|querySelector(All)?|addEventListener|removeEventListener|createElement|getElementById|parseAbi|parseAbiItem|require|import|split|join|closest|matchMedia|getContext|getPropertyValue|encodeFunctionData)$/.test(name)) return true;
    if (/^console\./.test(name)) return true;
  }
  return false;
}

/**
 * Every visible sentence in one file.
 * kind "page": written with <T> or t. kind "plain": shown later through tx.
 */
export function readFile(file, source = readFileSync(path.join(WEB, file), "utf8")) {
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const problems = [];
  const at = (node) => file + ":" + (root.getLineAndCharacterOfPosition(node.getStart(root)).line + 1);
  const problem = (node, why) => problems.push({ at: at(node), why, text: tidy(node.getText(root)).slice(0, 90) });
  const add = (node, key, kind) => found.push({ key: tidy(key), kind, at: at(node), file });

  const plain = (node) => {
    const parts = concatParts(node);
    if (!parts) return false;
    if (comparedOrNamed(node)) return true;
    for (const key of keysFromParts(parts)) if (looksLikeText(key)) add(node, key, "plain");
    for (const part of parts) if (typeof part !== "string") visit(part, { silent: false });
    return true;
  };

  const raw = (node) => {
    const parts = concatParts(node);
    if (parts) {
      if (parts.length > 1 || ts.isJsxExpression(node.parent) ? keysFromParts(parts).some(showsText) : keysFromParts(parts).some(looksLikeText)) problem(node, "wrap this text in t");
      for (const part of parts) if (typeof part !== "string") visit(part, { silent: false });
      return;
    }
    const e = unparen(node);
    if (ts.isConditionalExpression(e)) {
      visit(e.condition, {});
      raw(e.whenTrue);
      raw(e.whenFalse);
    } else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
      if (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) visit(e.left, {});
      else raw(e.left);
      raw(e.right);
    } else visit(e, {});
  };

  function visit(node, ctx) {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node)) return;
    if (isTagT(node)) {
      for (const key of keysFromT(node, problem)) add(node, key, "page");
      const inside = (n) => {
        if (ts.isJsxText(n)) return;
        if (ts.isJsxExpression(n)) {
          if (!n.expression) return;
          const e = unparen(n.expression);
          if (literalChoices(e)) return void (ts.isConditionalExpression(e) && visit(e.condition, {}));
          if (ts.isCallExpression(e) && e.expression.getText(root) === "v") return void e.arguments.forEach(raw);
          return visit(e, {});
        }
        if (ts.isJsxElement(n)) {
          visit(n.openingElement, {});
          n.children.forEach(inside);
          return;
        }
        visit(n, {});
      };
      node.children.forEach(inside);
      return;
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText(root) === "t") {
      const parts = concatParts(node.template);
      for (const key of keysFromParts(parts)) {
        if (key !== key.trim()) problem(node, "no space at the ends of a t text");
        add(node, key, "page");
      }
      for (const part of parts) if (typeof part !== "string") visit(part, {});
      return;
    }
    if (ts.isCallExpression(node) && node.expression.getText(root) === "t") {
      const choices = node.arguments.length === 1 ? literalChoices(node.arguments[0]) : null;
      if (!choices) problem(node, "t takes plain text; use tx for text from elsewhere");
      for (const key of choices ?? []) {
        if (key !== key.trim()) problem(node, "no space at the ends of a t text");
        if (key) add(node, key, "page");
      }
      return;
    }
    if (ts.isCallExpression(node) && node.expression.getText(root) === "tx") {
      node.arguments.forEach((a) => (literalLike(a) ? spread(a) : visit(a, {})));
      return;
    }
    if (ts.isJsxText(node)) {
      if (showsText(jsxTextValue(node.text))) problem(node, "put this text inside <T>");
      return;
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(root);
      if (SILENT_ATTRIBUTES.test(name)) {
        if (node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression && !/^(className|style|key|id|href|d)$/.test(name)) {
          const e = unparen(node.initializer.expression);
          if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) visit(e, {});
        }
        return;
      }
      const init = node.initializer;
      if (!init) return;
      if (ts.isStringLiteral(init)) {
        if (looksLikeText(init.text)) problem(node, "wrap this text in t");
      } else if (ts.isJsxExpression(init) && init.expression) raw(init.expression);
      return;
    }
    if (ts.isJsxExpression(node)) {
      if (node.expression) raw(node.expression);
      return;
    }
    if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression)) return;
    if (isText(node) || ts.isTemplateExpression(node) || (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      if (plain(node)) return;
    }
    ts.forEachChild(node, (c) => visit(c, ctx));
  }
  function literalLike(a) {
    return Boolean(concatParts(a)) || ts.isConditionalExpression(unparen(a));
  }
  function spread(a) {
    const e = unparen(a);
    if (concatParts(e)) return void plain(e);
    if (ts.isConditionalExpression(e)) {
      visit(e.condition, {});
      spread(e.whenTrue);
      spread(e.whenFalse);
      return;
    }
    visit(e, {});
  }
  visit(root, {});
  return { found, problems, source, isServer: /from "@\/lib\/i18n\/server"/.test(source) };
}

/** Source files that can hold text for a visitor. */
export function sourceFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(WEB, dir), { withFileTypes: true })) {
      if (/^(__tests__|node_modules|i18n)$/.test(entry.name)) continue;
      const file = dir + "/" + entry.name;
      if (entry.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(entry.name)) out.push(file);
    }
  };
  ["app", "components", "lib"].forEach(walk);
  return out.sort();
}
