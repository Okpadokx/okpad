/**
 * Runs one component's hooks without a browser, so races and late answers can be tested on the real file.
 * Child components are not run: they stay in the returned tree with their props.
 * A T node is expanded from the English catalog, because tests look for the English UI text.
 */
import { en } from "../../../messages/en.ts";

function englishMessage(key: string): string {
  let node: unknown = en;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return key;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : key;
}
type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: (() => void) | void; effect?: () => (() => void) | void; pending?: boolean };
type Runner = { slots: Slot[]; at: number; schedule: () => void };

let current: Runner | null = null;
const slot = (): [Slot, boolean, Runner] => {
  if (!current) throw new Error("A hook ran outside render().");
  const runner = current;
  const fresh = runner.at >= runner.slots.length;
  if (fresh) runner.slots.push({});
  return [runner.slots[runner.at++]!, fresh, runner];
};
const same = (a?: readonly unknown[], b?: readonly unknown[]) => Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

export function useState<T>(initial: T | (() => T)) {
  const [s, fresh, runner] = slot();
  if (fresh) {
    s.value = typeof initial === "function" ? (initial as () => T)() : initial;
    s.effect = undefined;
  }
  const set = (next: T | ((now: T) => T)) => {
    const value = typeof next === "function" ? (next as (now: T) => T)(s.value as T) : next;
    if (Object.is(value, s.value)) return;
    s.value = value;
    runner.schedule();
  };
  return [s.value as T, set] as const;
}
export function useRef<T>(initial: T) {
  const [s, fresh] = slot();
  if (fresh) s.value = { current: initial };
  return s.value as { current: T };
}
export function useMemo<T>(make: () => T, deps: readonly unknown[]) {
  const [s, fresh] = slot();
  if (fresh || !same(s.deps, deps)) Object.assign(s, { value: make(), deps });
  return s.value as T;
}
export const useCallback = <T>(fn: T, deps: readonly unknown[]) => useMemo(() => fn, deps);
export function useEffect(effect: () => (() => void) | void, deps?: readonly unknown[]) {
  const [s, fresh] = slot();
  if (fresh || !same(s.deps, deps)) Object.assign(s, { effect, deps, pending: true });
}
export const useLayoutEffect = useEffect;
export function useId() {
  return useMemo(() => "id", []);
}
export function useSyncExternalStore<T>(_: unknown, read: () => T) {
  return read();
}
export const createContext = (value: unknown) => ({ value });
export const useContext = (context: { value: unknown }) => context.value;
export const memo = <T>(component: T) => component;
export const forwardRef = <T>(component: T) => component;
export const cache = <T>(fn: T) => fn;
export const Fragment = "fragment";
export const isValidElement = (node: unknown): node is Node => Boolean(node && typeof node === "object" && "type" in node && "props" in node);
export function cloneElement(element: Node, props?: Record<string, unknown>, ...children: unknown[]) {
  return { type: element.type, props: { ...element.props, ...props, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } };
}
export type Node = { type: unknown; props: Record<string, unknown> };
export const jsx = (type: unknown, props: Record<string, unknown>): Node => ({ type, props });
export const jsxs = jsx;
export default { useState, useRef, useMemo, useCallback, useEffect, createContext, useContext, Fragment, cloneElement, isValidElement };

export function render<P, R>(component: (props: P) => R, props: P) {
  let latest = props;
  let alive = true;
  let queued = false;
  const runner: Runner = { slots: [], at: 0, schedule: () => undefined };
  const view = { tree: undefined as R, update, unmount };
  function paint() {
    for (let round = 0; ; round += 1) {
      if (round > 50) throw new Error("Endless re-render");
      queued = false;
      runner.at = 0;
      current = runner;
      try {
        view.tree = component(latest);
      } finally {
        current = null;
      }
      for (const s of runner.slots) {
        if (!s.pending) continue;
        s.pending = false;
        s.cleanup?.();
        s.cleanup = s.effect!();
      }
      if (!queued) return;
    }
  }
  let painting = false;
  runner.schedule = () => {
    if (!alive || queued) return;
    queued = true;
    if (painting) return;
    queueMicrotask(() => {
      if (alive && queued && !painting) run();
    });
  };
  function run() {
    painting = true;
    try {
      paint();
    } finally {
      painting = false;
    }
  }
  function update(next: P) {
    latest = next;
    run();
  }
  function unmount() {
    alive = false;
    for (const s of runner.slots) s.cleanup?.();
  }
  run();
  return view;
}

/** Every element in a tree, outermost first. */
export function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Node;
  return [element, ...elements(element.props.children)];
}
/** Visible text of a tree. Child components are not run, so their text is missing. */
export function text(node: unknown): string {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object" || !("props" in node)) return "";
  const props = (node as Node).props;
  if (typeof props.k === "string") {
    let shown = englishMessage(props.k);
    const vars = props.vars && typeof props.vars === "object" ? (props.vars as Record<string, unknown>) : {};
    const parts = props.parts && typeof props.parts === "object" ? (props.parts as Record<string, unknown>) : {};
    shown = shown.replace(/\{(\w+)\}/g, (_, name: string) => (name in vars ? text(vars[name]) || String(vars[name] ?? "") : ""));
    shown = shown.replace(/<(\w+)>([\s\S]*?)<\/\1>/g, (_, name: string, inner: string) => text(parts[name]) || inner);
    return shown;
  }
  return text(props.children);
}
