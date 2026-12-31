/** The launch image picker: pick, replace, remove, no image, and the URL that the launch stores. */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { elements, render, text } from "./helpers/reactStub.ts";
import { encodeMetadata } from "../metadata.ts";
import { hashTokenImage } from "../tokenImageStore.ts";
import { tokenImagePath } from "../tokenImage.ts";
import { EMPTY_LAUNCH_FORM, toLaunchInput } from "../launchForm.ts";

register("../../scripts/react-test-loader.mjs", { parentURL: import.meta.url, data: { mocks: {} } });

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const PNG2 = Uint8Array.from([...PNG.slice(0, -1), 0x53]);

if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => undefined;
}

const { ArtworkField } = (await import("../../components/ArtworkField.tsx")) as unknown as {
  ArtworkField: (props: {
    value: string;
    onChange: (v: string) => void;
    error?: string;
  }) => unknown;
};

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setTimeout(resolve, 10));
};

function fileInput(tree: unknown) {
  return elements(tree).find((node) => node.type === "input" && node.props.type === "file");
}

function button(tree: unknown, label: string) {
  return elements(tree).find((node) => node.type === "button" && text(node) === label);
}

function urlFor(bytes: Uint8Array) {
  return "https://example.public.blob.vercel-storage.com/" + tokenImagePath(hashTokenImage(bytes), "image/png");
}

function mockUploadFetch(t: { after: (fn: () => void) => void }) {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    if (href === "/api/token-images" && (!init || !init.method || init.method === "GET")) {
      return Response.json({ picker: true, configured: true });
    }
    if (href === "/api/token-images" && init?.method === "POST") {
      const body = init.body;
      const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new Uint8Array();
      return Response.json({ url: urlFor(bytes) });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

test("picking a PNG fills the image URL that the launch call stores", async (t) => {
  mockUploadFetch(t);
  let image = "";
  const view = render(ArtworkField, { value: image, onChange: (next: string) => void (image = next) });
  t.after(view.unmount);
  await settle();
  assert.match(text(view.tree), /Choose an image, or drag one here/);
  assert.equal(text(view.tree).includes("Image link"), false);

  const input = fileInput(view.tree);
  assert.ok(input);
  (input!.props.onChange as (event: { target: { files: File[] } }) => void)({
    target: { files: [new File([PNG], "dot.png", { type: "image/png" })] },
  });
  await settle();
  assert.equal(image, urlFor(PNG));

  const launch = toLaunchInput({ ...EMPTY_LAUNCH_FORM, name: "Moon Cat", symbol: "MCAT", image });
  const metadata = JSON.parse(encodeMetadata({ description: launch.description, image: launch.image, twitter: "", telegram: "", website: "" }));
  assert.equal(metadata.image, urlFor(PNG));
});

test("replacing and removing the image updates the launch URL", async (t) => {
  mockUploadFetch(t);
  let image = "";
  let view: ReturnType<typeof render<Parameters<typeof ArtworkField>[0], unknown>>;
  const onChange = (next: string) => {
    image = next;
    view.update({ value: image, onChange });
  };
  view = render(ArtworkField, { value: image, onChange });
  t.after(view.unmount);
  await settle();

  (fileInput(view.tree)!.props.onChange as (event: { target: { files: File[] } }) => void)({
    target: { files: [new File([PNG], "dot.png", { type: "image/png" })] },
  });
  await settle();
  assert.equal(image, urlFor(PNG));
  assert.ok(button(view.tree, "Change"));
  assert.ok(button(view.tree, "Remove"));

  (fileInput(view.tree)!.props.onChange as (event: { target: { files: File[] } }) => void)({
    target: { files: [new File([PNG2], "dot2.png", { type: "image/png" })] },
  });
  await settle();
  assert.equal(image, urlFor(PNG2));
  assert.notEqual(urlFor(PNG), urlFor(PNG2));

  (button(view.tree, "Remove")!.props.onClick as () => void)();
  await settle();
  assert.equal(image, "");
  const metadata = JSON.parse(encodeMetadata({ description: "", image, twitter: "", telegram: "", website: "" }));
  assert.equal(metadata.image, "");
});

test("a wrong type is rejected in the picker and does not fill the image URL", async (t) => {
  mockUploadFetch(t);
  let image = "";
  const view = render(ArtworkField, { value: "", onChange: (next: string) => void (image = next) });
  t.after(view.unmount);
  await settle();
  (fileInput(view.tree)!.props.onChange as (event: { target: { files: File[] } }) => void)({
    target: { files: [new File([Buffer.from("%PDF-1.4")], "notes.pdf", { type: "application/pdf" })] },
  });
  await settle();
  assert.equal(image, "");
  assert.match(text(view.tree), /Use a PNG, JPG, WebP or GIF image/);
});

test("the picker can launch with no image", async (t) => {
  mockUploadFetch(t);
  let changes = 0;
  const view = render(ArtworkField, { value: "", onChange: () => void (changes += 1) });
  t.after(view.unmount);
  await settle();
  assert.match(text(view.tree), /optional/);
  assert.equal(changes, 0);
  const launch = toLaunchInput({ ...EMPTY_LAUNCH_FORM, name: "Moon Cat", symbol: "MCAT", image: "" });
  const metadata = JSON.parse(encodeMetadata({ description: "", image: launch.image, twitter: "", telegram: "", website: "" }));
  assert.equal(metadata.image, "");
});

test("upload controls stay hidden until the capability check finishes", async (t) => {
  const realFetch = globalThis.fetch;
  let release: (value: Response) => void = () => undefined;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const posts: string[] = [];
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = String(input);
    if (init?.method === "POST") posts.push(href);
    if (href === "/api/token-images" && (!init || !init.method || init.method === "GET")) return pending;
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const view = render(ArtworkField, { value: "", onChange: () => undefined });
  t.after(view.unmount);
  await settle();
  assert.match(text(view.tree), /Checking image uploads/);
  assert.equal(fileInput(view.tree), undefined);
  assert.equal(posts.length, 0);

  release(Response.json({ picker: true, configured: true }));
  await settle();
  assert.match(text(view.tree), /Choose an image, or drag one here/);
  assert.ok(fileInput(view.tree));
});

test("an existing image can be removed when uploads are unavailable", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = (async () => Response.json({ picker: false })) as typeof fetch;
  let image = "https://example.com/old.png";
  let view: ReturnType<typeof render<Parameters<typeof ArtworkField>[0], unknown>>;
  const onChange = (next: string) => {
    image = next;
    view.update({ value: image, onChange });
  };
  view = render(ArtworkField, { value: image, onChange });
  t.after(view.unmount);
  await settle();
  assert.match(text(view.tree), /Image uploads aren't available right now/);
  assert.equal(text(view.tree).includes("Image link"), false);
  const remove = button(view.tree, "Remove");
  assert.ok(remove, "Remove is missing for an existing image");
  (remove!.props.onClick as () => void)();
  await settle();
  assert.equal(image, "");
});
