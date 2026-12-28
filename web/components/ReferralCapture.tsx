"use client";

import { useEffect } from "react";
import { captureReferrerFromUrl } from "@/lib/referrals";

export function ReferralCapture() {
  useEffect(() => {
    void captureReferrerFromUrl();
  }, []);

  return null;
}
