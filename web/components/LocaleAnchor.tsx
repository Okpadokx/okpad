"use client";

import { forwardRef, type AnchorHTMLAttributes } from "react";
import { useLocale } from "@/components/LocaleProvider";

/** A plain <a> to a page on this site, kept in the language of the page the visitor is on. */
export const LocaleAnchor = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement>>(function LocaleAnchor(
  { href, ...rest },
  ref,
) {
  const { href: localize } = useLocale();
  return <a ref={ref} href={href ? localize(href) : href} {...rest} />;
});
