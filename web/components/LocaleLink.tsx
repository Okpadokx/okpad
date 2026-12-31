"use client";

import NextLink from "next/link";
import { forwardRef, type ComponentProps } from "react";
import { useLocale } from "@/components/LocaleProvider";

type Props = ComponentProps<typeof NextLink>;

/** next/link that keeps the visitor in the language of the page they are on. */
const Link = forwardRef<HTMLAnchorElement, Props>(function LocaleLink({ href, ...rest }, ref) {
  const { href: localize } = useLocale();
  const next = typeof href === "string" ? localize(href) : href;
  return <NextLink ref={ref} href={next} {...rest} />;
});

export default Link;
