/** Only explicit opt-ins enable features that are still awaiting release approval. */
export function isFeatureEnabled(value: string | undefined): boolean {
  return value === "true";
}

export const CHINESE_SITE_ENABLED = isFeatureEnabled(process.env.NEXT_PUBLIC_OKPAD_ZH_ENABLED);
