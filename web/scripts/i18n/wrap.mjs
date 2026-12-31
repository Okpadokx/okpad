/**
 * Marks new English text for translation: puts <T> around text between tags and t around text in
 * attributes. English output does not change. Run it on files that gained text, then read the diff:
 *
 *   node scripts/i18n/wrap.mjs components/home/HomeIntro.tsx
 *
 * It leaves alone what it can't place safely and prints it. Running it twice changes nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { WEB, concatParts, hasLetters, isTagT, isText, jsxTextValue, literalChoices, looksLikeText, showsText, unparen } from "./source.mjs";

const INLINE = /^(span|strong|em|b|i|a|code|abbr|br|small|sup|sub|time|kbd|wbr|Link|LocaleAnchor|OutsideLink|AddressLink|InlineLink|Ext|Code)$/;
const WORDS = /^(aria-label|aria-roledescription|aria-valuetext|label|title|term|placeholder|note|alt|hint|problem|legend|aside|idle|heading|subtitle|intro|empty|about|ariaLabel|rows|items|children|value|detail|other|busy|lead|summary|caption|unit)$/;
const FIELDS = /^(term|children|title|label|text|note|detail|body|heading|summary|hint|description)$/;

const files = process.argv.slice(2);
for (const file of files) wrap(file);

function wrap(file) {
  const full = path.join(WEB, file);
  const source = readFileSync(full, "utf8");
  const root = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  const needsHook = new Set();
  let usesT = false;
  const at = (node) => file + ":" + (root.getLineAndCharacterOfPosition(node.getStart(root)).line + 1);
  const skip = (node, why) => console.log("  by hand " + at(node) + " " + why + ": " + node.getText(root).replace(/\s+/g, " ").slice(0, 100));
  const insert = (pos, text, order = 0) => edits.push({ start: pos, end: pos, text, order });
  const replace = (node, text) => edits.push({ start: node.getStart(root), end: node.getEnd(), text, order: 0 });

  /** The component or hook a piece of code runs in, or null at module level and inside plain helpers. */
  function owner(node) {
    let best = null;
    for (let n = node.parent; n; n = n.parent) {
      if (!(ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n))) continue;
      let name = n.name?.text;
      if (!name) {
        let p = n.parent;
        while (p && (ts.isCallExpression(p) || ts.isParenthesizedExpression(p))) p = p.parent;
        if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) name = p.name.text;
        else if (n.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) name = "Default";
      }
      if (name && /^([A-Z]|use[A-Z])/.test(name) && n.body && ts.isBlock(n.body)) best = n;
    }
    return best;
  }

  /** Turns an expression that shows text into its t form. Returns nothing; adds edits. */
  function words(node, allowT = true) {
    const e = unparen(node);
    if (ts.isCallExpression(e) && /^(t|tx|v)$/.test(e.expression.getText(root))) return void visit(e);
    if (ts.isTaggedTemplateExpression(e)) return void visit(e);
    if (ts.isConditionalExpression(e)) {
      visit(e.condition);
      words(e.whenTrue);
      words(e.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
      if (e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) visit(e.left);
      else words(e.left);
      words(e.right);
      return;
    }
    if (ts.isArrayLiteralExpression(e)) return void e.elements.forEach((x) => words(x));
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (ts.isPropertyAssignment(p) && FIELDS.test(p.name.getText(root))) words(p.initializer);
        else visit(p);
      }
      return;
    }
    const parts = concatParts(e);
    if (!parts || !parts.some((p) => typeof p === "string" && hasLetters(p)) || !(parts.length > 1 ? showsText : looksLikeText)(parts.map((p) => (typeof p === "string" ? p : literalChoices(p)?.[0] ?? "{0}")).join(""))) return void visit(e);
    const fn = owner(e);
    if (!fn || !allowT) return void skip(e, "outside a component");
    const first = parts[0];
    const last = parts[parts.length - 1];
    if ((typeof first === "string" && /^\s/.test(first)) || (typeof last === "string" && /\s$/.test(last))) return void skip(e, "part of a longer sentence");
    needsHook.add(fn);
    if (parts.length === 1) {
      insert(e.getStart(root), "t(");
      insert(e.getEnd(), ")", 1);
      return;
    }
    const esc = (text) => text.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    const body = parts.map((p) => {
      if (typeof p === "string") return esc(p);
      const inner = (ts.isParenthesizedExpression(p) ? p.expression : p).getText(root);
      return literalChoices(p) ? "${lit(" + inner + ")}" : "${" + inner + "}";
    });
    replace(e, "t`" + body.join("") + "`");
  }

  const tagName = (n) => (ts.isJsxElement(n) ? n.openingElement.tagName : n.tagName).getText(root);
  const isElement = (n) => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);

  function children(list) {
    // Split the children into runs of text and inline tags. Blocks such as p, div or button end a run.
    let run = [];
    const flush = () => {
      if (run.length) sentence(run);
      run = [];
    };
    for (const child of list) {
      if (isElement(child) && !INLINE.test(tagName(child))) {
        flush();
        visit(child);
      } else if (ts.isJsxFragment(child)) {
        flush();
        visit(child);
      } else run.push(child);
    }
    flush();
  }

  function sentence(run) {
    const value = (n) => (ts.isJsxText(n) ? jsxTextValue(n.text) : ts.isJsxExpression(n) && n.expression && isText(unparen(n.expression)) ? unparen(n.expression).text : null);
    const blank = (n) => (ts.isJsxText(n) && !jsxTextValue(n.text).trim()) || (ts.isJsxExpression(n) && (!n.expression || value(n)?.trim() === ""));
    while (run.length && blank(run[0])) run.shift();
    while (run.length && blank(run[run.length - 1])) run.pop();
    if (!run.length) return;
    const all = (list) => list.map((n) => (ts.isJsxText(n) ? jsxTextValue(n.text) : ts.isJsxElement(n) ? all(n.children) : (value(n) ?? "{0}"))).join("");
    const text = run.some((n) => ts.isJsxText(n) && hasLetters(jsxTextValue(n.text))) && showsText(all(run));
    if (!text) {
      for (const n of run) {
        if (ts.isJsxExpression(n)) n.expression && words(n.expression);
        else visit(n);
      }
      return;
    }
    usesT = true;
    const first = run[0];
    const last = run[run.length - 1];
    let start = first.getFullStart();
    let end = last.getEnd();
    if (ts.isJsxText(first)) {
      const lead = /^\s*/.exec(source.slice(start, end))[0];
      if (lead.includes("\n")) start += lead.length;
    }
    if (ts.isJsxText(last)) {
      const tail = /\s*$/.exec(source.slice(start, end))[0];
      if (tail.includes("\n")) end -= tail.length;
    }
    insert(start, "<T>", -1);
    insert(end, "</T>", 2);
    inside(run);
  }

  /** Children of a <T>: values get v(...), tags stay as they are. */
  function inside(list) {
    for (const n of list) {
      if (ts.isJsxText(n)) continue;
      if (ts.isJsxExpression(n)) {
        if (!n.expression) continue;
        const e = unparen(n.expression);
        if (literalChoices(e) || isElement(e)) {
          if (isElement(e)) inside([e]);
          continue;
        }
        if (ts.isCallExpression(e) && e.expression.getText(root) === "v") continue;
        insert(n.expression.getStart(root), "v(");
        insert(n.expression.getEnd(), ")", 1);
        words(n.expression);
      } else if (ts.isJsxElement(n)) {
        visit(n.openingElement);
        inside(n.children);
      } else visit(n);
    }
  }

  function visit(node) {
    if (ts.isJsxElement(node)) {
      if (isTagT(node)) return;
      visit(node.openingElement);
      children(node.children);
      return;
    }
    if (ts.isJsxFragment(node)) return void children(node.children);
    if (ts.isJsxAttribute(node)) {
      const init = node.initializer;
      if (!init) return;
      const wordy = WORDS.test(node.name.getText(root));
      if (ts.isStringLiteral(init)) {
        if (!wordy || !looksLikeText(init.text)) return;
        const fn = owner(node);
        if (!fn) return void skip(node, "outside a component");
        needsHook.add(fn);
        insert(init.getStart(root), "{t(");
        insert(init.getEnd(), ")}", 1);
      } else if (ts.isJsxExpression(init) && init.expression) {
        if (wordy) words(init.expression);
        else visit(init.expression);
      }
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(root);

  const server = !/^["']use client["']/m.test(source) && /^app\//.test(file);
  for (const fn of needsHook) {
    const body = fn.body.getText(root);
    if (/\b(useLocale|serverText)\(\)/.test(body)) {
      if (!/\bt\b[^;]*(useLocale|serverText)\(\)/.test(body)) console.log("  by hand " + at(fn) + " take t from useLocale()");
      continue;
    }
    insert(fn.body.getStart(root) + 1, server ? "\n  const { t } = await serverText();" : "\n  const { t } = useLocale();");
    if (server && !fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) console.log("  by hand " + at(fn) + " make it async");
  }
  if (!edits.length) return;
  const inserted = edits.map((e) => e.text).join(" ");
  const names = [];
  const has = (name) => new RegExp("import[^;]*\\b" + name + "\\b[^;]*from \"@/(components/(T|LocaleProvider)|lib/i18n/[a-z]+)\"").test(source);
  const lines = [];
  if (server) {
    if (usesT && !has("T")) names.push("T");
    if (needsHook.size && !has("serverText")) names.push("serverText");
    if (names.length) lines.push('import { ' + names.join(", ") + ' } from "@/lib/i18n/server";');
  } else {
    if (usesT && !has("T")) lines.push('import { T } from "@/components/T";');
    if (needsHook.size && !has("useLocale")) lines.push('import { useLocale } from "@/components/LocaleProvider";');
  }
  const marks = [];
  if (/\bv\(/.test(inserted) && !has("v")) marks.push("v");
  if (/\blit\(/.test(inserted) && !has("lit")) marks.push("lit");
  if (marks.length) lines.push("import { " + marks.sort().join(", ") + ' } from "@/lib/i18n/text";');
  if (lines.length) {
    const imports = root.statements.filter(ts.isImportDeclaration);
    const spot = imports.length ? imports[imports.length - 1].getEnd() : 0;
    insert(spot, "\n" + lines.join("\n"));
  }
  // Last position first. At one position: the replacement, then openings from the inside out, then closings from the outside in.
  const rank = (e) => (e.end > e.start ? 0 : e.order <= 0 ? 1 : 2);
  edits.forEach((e, i) => (e.at = i));
  edits.sort((a, b) => b.start - a.start || rank(a) - rank(b) || (rank(a) === 1 ? b.at - a.at : a.at - b.at));
  // Edits inside a replaced text are already part of it.
  let out = source;
  let floor = Infinity;
  for (const e of edits) {
    if (e.end > floor) throw new Error("Overlapping edits in " + file);
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    if (e.end > e.start) floor = e.start;
  }
  writeFileSync(full, out);
  console.log("wrapped " + file + " (" + edits.length + ")");
}
