/** Launching without a wallet: a clear ask, then a clear next step, and never a launch on its own. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { render } from "./helpers/reactStub.ts";

register("../../scripts/react-test-loader.mjs", import.meta.url);
const { useConnectFirst, CONNECT_FIRST, CONNECTED_NOW } = (await import("../../components/launch/useConnectFirst.ts" as string)) as typeof import("../../components/launch/useConnectFirst.ts");

test("the visitor is asked to connect, and the message moves on once a wallet is there", (t) => {
  const notes: unknown[] = [];
  let opened = 0;
  const setNote = (note: unknown) => void notes.push(note);
  const openLogin = () => void (opened += 1);
  const view = render(useConnectFirst, { connected: false, openLogin, setNote });
  t.after(view.unmount);
  assert.deepEqual(notes, [], "nothing is said before Launch is pressed");
  view.tree();
  assert.equal(opened, 1);
  assert.deepEqual(notes, [{ tone: "info", message: CONNECT_FIRST }]);
  view.update({ connected: true, openLogin, setNote });
  assert.deepEqual(notes.slice(1), [{ tone: "info", message: CONNECTED_NOW }]);
  view.update({ connected: false, openLogin, setNote });
  view.update({ connected: true, openLogin, setNote });
  assert.equal(notes.length, 2, "connecting later for another reason says nothing here");
});

test("the launch form checks the fields first, then asks for a wallet before anything is read or sent", () => {
  const source = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  const submit = source.slice(source.indexOf("async function submit()"));
  const [fields, ask, lock, send] = ["validateLaunchForm(toLaunchInput(form))", "connectFirst();", "launchLock.current = true;\n    setLaunching(true);\n    setNote({ tone: \"info\", message: \"Checking your wallet", "guarded("].map((part) => submit.indexOf(part));
  assert.ok(fields! > 0 && ask! > fields! && lock! > ask! && send! > lock!, [fields, ask, lock, send].join());
});

test("with no wallet connected, launch asks to connect before the empty form", () => {
  const wizard = readFileSync(new URL("../../components/launch/LaunchWizard.tsx", import.meta.url), "utf8");
  const gate = wizard.indexOf("if (!account)");
  const form = wizard.indexOf("launch-step-");
  const connect = wizard.indexOf('data-testid="launch-connect-button"');
  assert.ok(gate > 0 && connect > gate && form > connect, "the connect ask must come before the form");
  assert.match(wizard, /Connect a wallet to launch your token/);
  const app = readFileSync(new URL("../../components/LaunchApp.tsx", import.meta.url), "utf8");
  assert.match(app, /onConnect=\{session\.openLogin\}/);
});
