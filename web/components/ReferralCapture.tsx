"use client";

import { useEffect } from "react";

export function ReferralCapture() {
  useEffect(() => {
    // The referral code brings in chain-reading code, so only visitors who arrive on a referral link load it.
    if (!new URLSearchParams(window.location.search).has("ref")) return;
    void import("@/lib/referrals").then((referrals) => referrals.captureReferrerFromUrl()).catch(() => undefined);
  }, []);

  return null;
}
