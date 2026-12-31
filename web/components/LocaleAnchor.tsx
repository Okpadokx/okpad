"use client";

import type { ComponentProps } from "react";
import { useLocalHref } from "@/components/LocaleProvider";

/** A plain <a> to a page of this site, in the language of the page. */
export function LocaleAnchor({ href, ...rest }: ComponentProps<"a">) {
  const local = useLocalHref();
  return <a href={href === undefined ? href : local(href)} {...rest} />;
}
