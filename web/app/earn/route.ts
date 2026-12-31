import { NextResponse } from "next/server";
import { claimRedirectPath } from "@/lib/appTab";

/** Old /earn links, including a query string, move to /claim. */
export function GET(request: Request) {
  const url = new URL(request.url);
  return NextResponse.redirect(new URL(claimRedirectPath(url.search), url.origin), 308);
}
