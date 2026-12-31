import sharp from "sharp";
import { withDeadline } from "./deadline.ts";
import { downloadPublicImage } from "./imageHash.ts";

const ART_MS = 2_500;
const ART = 320;
const artCache = new Map<string, string | null>();

/** Token artwork as a square PNG data URL. Missing or broken images return null. */
export async function shareCardArtwork(url: string | undefined): Promise<string | null> {
  if (!url) return null;
  const known = artCache.get(url);
  if (known !== undefined) return known;
  let data: string | null = null;
  try {
    const bytes = await withDeadline(downloadPublicImage(url), ART_MS);
    if (bytes) {
      const png = await sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize(ART, ART, { fit: "cover" }).png().toBuffer();
      data = "data:image/png;base64," + png.toString("base64");
    }
  } catch {
    return null;
  }
  if (artCache.size >= 40) artCache.delete(artCache.keys().next().value as string);
  artCache.set(url, data);
  return data;
}

export function clearShareCardArtworkCache(): void {
  artCache.clear();
}
