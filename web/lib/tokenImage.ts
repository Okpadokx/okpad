/**
 * Token image files for the launch form. Shared by the browser picker and the upload routes.
 * The launch still stores an https URL in metadata, the same field a pasted link used to fill.
 */

export const TOKEN_IMAGE_PREFIX = "token-images/";
export const TOKEN_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
/** Short burst only. Shared across server instances when KV is connected. */
export const TOKEN_IMAGE_BURST_NAME = "token-image-uploads";
export const TOKEN_IMAGE_BURST_LIMIT = 20;
export const TOKEN_IMAGE_BURST_WINDOW_MS = 60_000;
export const TOKEN_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export const TOKEN_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const TOKEN_IMAGE_PATH = /^token-images\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/;
export const TOKEN_IMAGE_HASH = /^[a-f0-9]{64}$/;

export type TokenImageType = (typeof TOKEN_IMAGE_TYPES)[number];
export type TokenImageExt = "png" | "jpg" | "webp" | "gif";

export const TOKEN_IMAGE_TYPE_ERROR = "Use a PNG, JPG, WebP or GIF image.";
export const TOKEN_IMAGE_SIZE_ERROR = "That file is over 4 MB. Use a smaller image.";
export const TOKEN_IMAGE_MISSING_TOKEN = "TOKEN_IMAGE_READ_WRITE_TOKEN is not set.";

const EXT_FOR_TYPE: Record<TokenImageType, TokenImageExt> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const TYPE_FOR_EXT: Record<TokenImageExt, TokenImageType> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** Detects PNG, JPG, WebP or GIF from the leading bytes. SVG and anything else return null. */
export function sniffTokenImageType(bytes: Uint8Array): TokenImageType | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  return null;
}

export function tokenImageExt(type: TokenImageType): TokenImageExt {
  return EXT_FOR_TYPE[type];
}

export function tokenImageTypeFromExt(ext: string): TokenImageType | null {
  return ext in TYPE_FOR_EXT ? TYPE_FOR_EXT[ext as TokenImageExt] : null;
}

export function tokenImagePath(hash: string, type: TokenImageType): string {
  return TOKEN_IMAGE_PREFIX + hash + "." + tokenImageExt(type);
}

export function parseTokenImagePath(pathname: string): { hash: string; ext: TokenImageExt; type: TokenImageType } | null {
  if (!TOKEN_IMAGE_PATH.test(pathname)) return null;
  const name = pathname.slice(TOKEN_IMAGE_PREFIX.length);
  const dot = name.lastIndexOf(".");
  const hash = name.slice(0, dot);
  const ext = name.slice(dot + 1) as TokenImageExt;
  const type = tokenImageTypeFromExt(ext);
  return type ? { hash, ext, type } : null;
}

/** Browser-side check before any upload starts. */
export function tokenImageFileProblem(file: { type: string; size: number; name: string }): string | null {
  const looksSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  if (looksSvg) return TOKEN_IMAGE_TYPE_ERROR;
  if (file.type && !(TOKEN_IMAGE_TYPES as readonly string[]).includes(file.type)) return TOKEN_IMAGE_TYPE_ERROR;
  if (file.size <= 0) return TOKEN_IMAGE_TYPE_ERROR;
  if (file.size > TOKEN_IMAGE_MAX_BYTES) return TOKEN_IMAGE_SIZE_ERROR;
  return null;
}

export function bytesToHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const b of view) out += b.toString(16).padStart(2, "0");
  return out;
}

/** True when the URL is a public Vercel Blob address under token-images/. */
export function isTokenImageBlobUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password || url.port) return false;
    if (!url.hostname.endsWith(".public.blob.vercel-storage.com")) return false;
    return parseTokenImagePath(url.pathname.replace(/^\/+/, "")) !== null;
  } catch {
    return false;
  }
}
