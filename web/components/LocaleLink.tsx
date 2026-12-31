"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";
import { useLocalHref } from "@/components/LocaleProvider";

/** next/link that stays in the language of the page. Use it for every link to a page of this site. */
export default function Link({ href, ...rest }: ComponentProps<typeof NextLink>) {
  const local = useLocalHref();
  return <NextLink href={typeof href === "string" ? local(href) : href} {...rest} />;
}
