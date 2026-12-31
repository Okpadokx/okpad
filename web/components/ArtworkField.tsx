"use client";

import { upload } from "@vercel/blob/client";
import { useEffect, useRef, useState } from "react";
import {
  TOKEN_IMAGE_ACCEPT,
  TOKEN_IMAGE_SIZE_ERROR,
  TOKEN_IMAGE_TYPE_ERROR,
  bytesToHex,
  sniffTokenImageType,
  tokenImageFileProblem,
  tokenImagePath,
} from "@/lib/tokenImage";

const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const MAX_SIDE = 512;
const TARGET_BYTES = 400 * 1024;

type Mode = "checking" | "picker" | "upload" | "link";

/** Shrinks and compresses an image in the browser before upload. Animated GIFs are sent as they are. */
async function compressImage(file: File): Promise<Blob> {
  if (file.type === "image/gif") {
    if (file.size > 1024 * 1024) throw new Error("That GIF is over 1 MB. Use a smaller GIF or a still image.");
    return file;
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("That image couldn't be opened. Try a PNG, JPG, WebP or GIF.");
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser couldn't prepare the image. Paste an image link instead.");
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  let best: Blob | null = null;
  for (const quality of [0.86, 0.76, 0.66, 0.55]) {
    const blob = (await encode("image/webp", quality)) ?? (await encode("image/jpeg", quality));
    if (!blob) break;
    best = blob;
    if (blob.size <= TARGET_BYTES) break;
  }
  if (!best) throw new Error("Your browser couldn't prepare the image. Paste an image link instead.");
  return best;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return bytesToHex(await crypto.subtle.digest("SHA-256", bytes));
}

export function ArtworkField({
  value,
  onChange,
  error,
  inputRef,
  onBusyChange,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
  inputRef?: (el: HTMLElement | null) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>("checking");
  const [configured, setConfigured] = useState(true);
  const [configError, setConfigError] = useState("");
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState("");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const objectUrl = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/token-images", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { picker: false }))
      .then((data: { picker?: boolean; configured?: boolean; error?: string }) => {
        if (cancelled) return;
        if (data?.picker) {
          setMode("picker");
          setConfigured(data.configured !== false);
          setConfigError(data.error || "");
          return;
        }
        return fetch("/api/artwork", { cache: "no-store" })
          .then((res) => (res.ok ? res.json() : { enabled: false }))
          .then((artwork: { enabled?: boolean }) => {
            if (!cancelled) setMode(artwork?.enabled ? "upload" : "link");
          });
      })
      .catch(() => {
        if (!cancelled) setMode("link");
      });
    return () => {
      cancelled = true;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  function setBusyState(next: boolean) {
    setBusy(next);
    onBusyChange?.(next);
  }

  function setLocalPreview(blob: Blob | null) {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = blob ? URL.createObjectURL(blob) : "";
    setPreview(objectUrl.current);
  }

  async function handlePickerFile(file: File | undefined) {
    if (!file) return;
    setLocalError("");
    const problem = tokenImageFileProblem(file);
    if (problem) {
      setLocalError(problem);
      return;
    }
    if (!configured) {
      setLocalError(configError || "TOKEN_IMAGE_READ_WRITE_TOKEN is not set.");
      return;
    }
    setBusyState(true);
    try {
      const bytes = await file.arrayBuffer();
      const sniffed = sniffTokenImageType(new Uint8Array(bytes));
      if (!sniffed) throw new Error(TOKEN_IMAGE_TYPE_ERROR);
      if (bytes.byteLength > 4 * 1024 * 1024) throw new Error(TOKEN_IMAGE_SIZE_ERROR);
      const hash = await sha256Hex(bytes);
      const pathname = tokenImagePath(hash, sniffed);
      const lookup = await fetch("/api/token-images?pathname=" + encodeURIComponent(pathname), { cache: "no-store" });
      const found = (await lookup.json().catch(() => ({}))) as { exists?: boolean; url?: string; error?: string };
      if (!lookup.ok) throw new Error(found.error || "The image couldn't be uploaded. Try again.");
      let url = found.exists && found.url ? found.url : "";
      if (!url) {
        try {
          const blob = await upload(pathname, file, {
            access: "public",
            handleUploadUrl: "/api/token-images",
            contentType: sniffed,
          });
          url = blob.url;
        } catch {
          const again = await fetch("/api/token-images?pathname=" + encodeURIComponent(pathname), { cache: "no-store" });
          const raced = (await again.json().catch(() => ({}))) as { exists?: boolean; url?: string };
          if (!again.ok || !raced.exists || !raced.url) throw new Error("The image couldn't be uploaded. Try again.");
          url = raced.url;
        }
      }
      const confirm = await fetch("/api/token-images/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const saved = (await confirm.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!confirm.ok || !saved.url) throw new Error(saved.error || "The image couldn't be uploaded. Try again.");
      setLocalPreview(file);
      onChange(saved.url);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "The image couldn't be uploaded. Try again.");
    } finally {
      setBusyState(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setLocalError("");
    const looksSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
    if (looksSvg || (file.type && !ACCEPTED.includes(file.type))) {
      setLocalError("Use a PNG, JPG, WebP or GIF image.");
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setLocalError("That file is over 15 MB. Use a smaller image.");
      return;
    }
    setBusyState(true);
    try {
      const blob = await compressImage(file);
      const res = await fetch("/api/artwork", {
        method: "POST",
        headers: { "Content-Type": blob.type || "application/octet-stream" },
        body: blob,
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (res.status === 503) {
        setMode("link");
        throw new Error("Image uploads aren't available right now. Paste an image link instead.");
      }
      if (!res.ok || !data.url) throw new Error(data.error || "The image couldn't be uploaded. Try again.");
      setLocalPreview(blob);
      onChange(data.url);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "The image couldn't be uploaded. Try again.");
    } finally {
      setBusyState(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  function remove() {
    setLocalPreview(null);
    setLocalError("");
    onChange("");
  }

  const shownError = localError || error;
  const errorId = "launch-image-error";
  const border = shownError ? "border-sell" : dragging ? "border-chrome/60" : "border-white/[0.12]";

  if (mode === "picker") {
    const shownPreview = preview || value;
    return (
      <div className="text-sm">
        <div className="mb-1.5 text-sm font-medium text-ink">
          Token image <span className="font-normal text-mute"> (optional)</span>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept={TOKEN_IMAGE_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => void handlePickerFile(e.target.files?.[0])}
        />
        {value ? (
          <div className={"flex flex-col gap-3 rounded-lg border px-3 py-3 sm:flex-row sm:items-center " + border}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shownPreview} alt="Token image preview" className="h-24 w-24 shrink-0 rounded-lg border border-white/[0.12] object-cover" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-ink">Image added</p>
              <p className="mt-0.5 text-xs text-mute">PNG, JPG, WebP or GIF, up to 4 MB.</p>
            </div>
            <div className="flex gap-3">
              <button
                ref={(el) => inputRef?.(el)}
                id="launch-image"
                type="button"
                onClick={() => fileInput.current?.click()}
                className="text-sm text-mute underline decoration-white/25 underline-offset-4 transition-colors hover:text-ink"
                disabled={busy}
              >
                Replace
              </button>
              <button type="button" onClick={remove} className="text-sm text-mute underline decoration-white/25 underline-offset-4 transition-colors hover:text-ink" disabled={busy}>
                Remove
              </button>
            </div>
          </div>
        ) : (
          <button
            ref={(el) => inputRef?.(el)}
            id="launch-image"
            type="button"
            aria-describedby={shownError ? errorId : "launch-image-help"}
            aria-invalid={shownError ? true : undefined}
            disabled={busy}
            onClick={() => {
              setLocalError("");
              fileInput.current?.click();
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handlePickerFile(e.dataTransfer.files?.[0]);
            }}
            className={"flex w-full items-center gap-3 rounded-lg border border-dashed px-3 py-4 text-left transition-colors " + border}
          >
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-white/[0.12] text-mute" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 20 20" fill="none">
                <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" stroke="currentColor" strokeWidth="1.3" />
                <circle cx="7" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.2" />
                <path d="M4 14.5l4-4 3 3 2-2 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-ink">{busy ? "Uploading image…" : "Choose an image, or drag one here"}</span>
              <span id="launch-image-help" className="mt-0.5 block text-xs text-mute">PNG, JPG, WebP or GIF, up to 4 MB.</span>
            </span>
          </button>
        )}
        {shownError ? <span id={errorId} className="mt-1.5 block text-sm text-sell">{shownError}</span> : null}
      </div>
    );
  }

  if (mode !== "upload") {
    return (
      <label className="text-sm text-mute">
        Image link <span className="text-xs">(optional)</span>
        <input
          ref={(el) => inputRef?.(el)}
          id="launch-image"
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? errorId : undefined}
          className={"mt-1 w-full rounded-xl border px-3 py-2 text-ink outline-none transition-colors placeholder:text-mute " + (shownError ? "border-sell focus:border-sell focus:ring-1 focus:ring-sell/30" : "border-white/[0.08] focus:border-chrome/60 focus:ring-1 focus:ring-chrome/25")}
          placeholder="https://... or ipfs://... link to your token image"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={mode === "checking"}
        />
        {shownError ? <span id={errorId} className="mt-1 block text-xs text-sell">{shownError}</span> : null}
      </label>
    );
  }

  const shownPreview = preview || value;

  return (
    <div className="text-sm text-mute">
      <span id="launch-image-label">
        Token image <span className="text-xs">(optional)</span>
      </span>
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      {value ? (
        <div className={"mt-1 flex items-center gap-3 rounded-xl border px-3 py-2 " + border}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shownPreview} alt="Token image preview" className="h-14 w-14 shrink-0 rounded-lg border border-line object-cover" />
          <div className="min-w-0 flex-1 text-sm text-ink">Image added</div>
          <button
            ref={(el) => inputRef?.(el)}
            id="launch-image"
            type="button"
            onClick={() => fileInput.current?.click()}
            className="rounded-lg px-2 py-1 text-sm text-mute transition-colors hover:text-ink"
            disabled={busy}
          >
            Change
          </button>
          <button type="button" onClick={remove} className="rounded-lg px-2 py-1 text-sm text-mute transition-colors hover:text-ink" disabled={busy}>
            Remove
          </button>
        </div>
      ) : (
        <button
          ref={(el) => inputRef?.(el)}
          id="launch-image"
          type="button"
          aria-labelledby="launch-image-label"
          aria-describedby={shownError ? errorId : "launch-image-help"}
          aria-invalid={shownError ? true : undefined}
          disabled={busy}
          onClick={() => {
            setLocalError("");
            fileInput.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFile(e.dataTransfer.files?.[0]);
          }}
          className={"mt-1 flex w-full items-center gap-3 rounded-xl border border-dashed px-3 py-4 text-left transition-colors " + border}
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] text-mute" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" stroke="currentColor" strokeWidth="1.3" />
              <circle cx="7" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.2" />
              <path d="M4 14.5l4-4 3 3 2-2 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="block text-sm text-ink">{busy ? "Uploading image…" : "Choose an image, or drag one here"}</span>
            <span id="launch-image-help" className="mt-0.5 block text-xs text-mute">PNG, JPG, WebP or GIF. It's resized for you.</span>
          </span>
        </button>
      )}
      {shownError ? <span id={errorId} className="mt-1 block text-xs text-sell">{shownError}</span> : null}
    </div>
  );
}
