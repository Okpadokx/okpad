"use client";

import type { ReactNode } from "react";
import { useLocale } from "@/components/LocaleProvider";

/**
 * A sentence on the page. In English it shows its children as they are; in Chinese it looks up the
 * whole sentence, with links and values moved to where Chinese needs them. Values go in v(...).
 */
export function T({ children }: { children: ReactNode }) {
  return <>{useLocale().rich(children)}</>;
}
