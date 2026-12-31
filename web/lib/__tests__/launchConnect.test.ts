/** Launching without a wallet: a clear ask, then a clear next step, and never a launch on its own. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";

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

const { LaunchWizard } = (await import("../../components/launch/LaunchWizard.tsx" as string)) as {
  LaunchWizard: (props: object) => unknown;
};
const { EMPTY_LAUNCH_FORM } = await import("../launchForm.ts");

const ACCOUNT = "0x1111111111111111111111111111111111111111" as const;

function launchState() {
  return {
    form: EMPTY_LAUNCH_FORM,
    step: "token" as const,
    errors: {},
    note: null,
    restored: false,
    setup: null,
    launched: null,
    imageUploading: false,
    setImageUploading() {},
    update() {},
    check() {},
    setNote() {},
    showErrors() {},
    goTo() {},
    next() {},
    back() {},
    reset() {},
    finish() {},
  };
}

function wizardProps(account: `0x${string}` | null, onConnect: () => void) {
  return {
    launch: launchState(),
    chainKey: "mainnet" as const,
    account,
    okbBalance: 0n,
    usdPrices: {},
    pairCoins: null,
    deployed: true,
    launching: false,
    pendingHash: null,
    customSalt: "" as const,
    onCustomSalt() {},
    onSubmit() {},
    onConnect,
  };
}

const byTestId = (tree: unknown, id: string) => elements(tree).filter((node) => node.props["data-testid"] === id);

test("with no wallet the connect screen shows and the form is hidden, and connecting shows the form", (t) => {
  let opened = 0;
  const view = render(LaunchWizard, wizardProps(null, () => void (opened += 1)));
  t.after(view.unmount);

  assert.equal(byTestId(view.tree, "launch-connect").length, 1, "the connect screen is shown");
  assert.equal(byTestId(view.tree, "launch-connect-button").length, 1);
  assert.match(text(view.tree), /Connect a wallet to launch your token/);
  assert.equal(byTestId(view.tree, "launch-step-token").length, 0, "the form stays hidden");
  assert.equal(elements(view.tree).some((node) => node.props.id === "launch-name"), false);
  assert.equal(byTestId(view.tree, "launch-next").length, 0);

  (byTestId(view.tree, "launch-connect-button")[0]!.props.onClick as () => void)();
  assert.equal(opened, 1, "Connect wallet opens login");

  view.update(wizardProps(ACCOUNT, () => void (opened += 1)));
  assert.equal(byTestId(view.tree, "launch-connect").length, 0, "the connect screen goes away");
  assert.equal(byTestId(view.tree, "launch-step-token").length, 1, "the form is shown");
  assert.equal(byTestId(view.tree, "launch-next").length, 1);
  assert.match(text(view.tree), /Launch a token/);
});
