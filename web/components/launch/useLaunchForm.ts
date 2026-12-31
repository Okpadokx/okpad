"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { revealField, type ActionNote } from "@/components/ActionFeedback";
import { countLaunchErrors, firstLaunchErrorField, validateLaunchForm, type LaunchField, type LaunchFieldErrors } from "@/lib/formErrors";
import { BUILD_PAGE_ENABLED } from "@/lib/config";
import {
  EMPTY_LAUNCH_FORM,
  LAUNCH_STEPS,
  clearLaunchDraft,
  errorsForStep,
  isEmptyForm,
  readLaunchDraft,
  stepIndex,
  stepOfField,
  toLaunchInput,
  writeLaunchDraft,
  type LaunchForm,
  type LaunchStepId,
} from "@/lib/launchForm";
import { applyLaunchSetup, setupFromSearch, withoutSetup, type LaunchSetupId } from "@/lib/launchSetup";

export const LAUNCH_FIELD_IDS: Record<LaunchField, string> = {
  image: "launch-image",
  name: "launch-name",
  symbol: "launch-symbol",
  description: "launch-description",
  devBuy: "launch-dev-buy",
  feeRecipient: "launch-fee-recipient",
  twitter: "launch-twitter",
  telegram: "launch-telegram",
  website: "launch-website",
};

export const LAUNCH_HEADING_ID = "launch-step-heading";

export type LaunchedToken = { address: Address | null; hash: string; name: string; symbol: string; image: string };

/**
 * Forms on screen now. A launch can finish after someone switched tabs and came back to a fresh
 * copy of the form, and that copy must show the result instead of offering to launch again.
 */
const openForms = new Set<(result: LaunchedToken) => void>();

/** Values, steps, field errors and the saved draft for the launch form. Sending the launch stays in LaunchView. */
export function useLaunchForm() {
  const [form, setForm] = useState<LaunchForm>(EMPTY_LAUNCH_FORM);
  const [step, setStep] = useState<LaunchStepId>("token");
  const [errors, setErrors] = useState<LaunchFieldErrors>({});
  const [note, setNote] = useState<ActionNote>(null);
  const [restored, setRestored] = useState(false);
  /** The /build example whose settings were just filled in. */
  const [setup, setSetup] = useState<LaunchSetupId | null>(null);
  const [launched, setLaunched] = useState<LaunchedToken | null>(null);
  /** True while an image is uploading. It can finish on a later step, so launching waits for it. */
  const [imageUploading, setImageUploading] = useState(false);
  const loaded = useRef(false);
  /** Always the newest values, because an artwork upload can finish after more typing. */
  const latest = useRef({ form, errors });
  latest.current = { form, errors };
  /** What to focus once the next step is on screen: a field with a problem, or the step heading. */
  const focusNext = useRef<LaunchField | "heading" | null>(null);

  useEffect(() => {
    const draft = readLaunchDraft();
    const picked = BUILD_PAGE_ENABLED ? setupFromSearch(window.location.search) : null;
    if (picked) {
      const next = applyLaunchSetup(draft?.form ?? EMPTY_LAUNCH_FORM, picked);
      setForm(next);
      setSetup(picked);
      // Saved before the address changes, so nothing is lost if the form is opened again.
      writeLaunchDraft({ form: next, step: "token" });
      window.history.replaceState(window.history.state, "", withoutSetup(window.location.href));
    } else if (draft) {
      setForm(draft.form);
      setStep(draft.step);
      setRestored(true);
    }
    loaded.current = true;
    const show = (result: LaunchedToken) => {
      setNote(null);
      setRestored(false);
      setLaunched(result);
    };
    openForms.add(show);
    return () => {
      openForms.delete(show);
    };
  }, []);

  useEffect(() => {
    if (!loaded.current || launched) return;
    const timer = setTimeout(() => writeLaunchDraft({ form, step }), 300);
    return () => clearTimeout(timer);
  }, [form, step, launched]);

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    if (target !== "heading") {
      revealField(document.getElementById(LAUNCH_FIELD_IDS[target]));
      return;
    }
    const heading = document.getElementById(LAUNCH_HEADING_ID);
    heading?.focus({ preventScroll: true });
    // Only scroll when the top of the step is off screen, so short steps don't jump.
    if (heading && heading.getBoundingClientRect().top < 80) window.scrollTo({ top: 0 });
  }, [step, errors]);

  const update = useCallback((patch: Partial<LaunchForm>) => {
    const next = { ...latest.current.form, ...patch };
    const before = latest.current.errors;
    latest.current = { form: next, errors: before };
    setForm(next);
    // A red message goes away as soon as its field is fixed, and never appears while typing.
    if (countLaunchErrors(before) === 0) return;
    const current = validateLaunchForm(toLaunchInput(next));
    const left: LaunchFieldErrors = {};
    for (const field of Object.keys(before) as LaunchField[]) if (current[field]) left[field] = current[field];
    setErrors(left);
    if (countLaunchErrors(left) === 0) setNote((value) => (value?.tone === "error" ? null : value));
  }, []);

  /** Opens the step with the first problem and puts the cursor on it. */
  const showErrors = useCallback((found: LaunchFieldErrors) => {
    const first = firstLaunchErrorField(found);
    if (!first) return;
    focusNext.current = first;
    setErrors({ ...found });
    setStep(stepOfField(first));
    const count = countLaunchErrors(errorsForStep(found, stepOfField(first)));
    setNote({
      tone: "error",
      message: count === 1 ? "Fix the field marked in red to continue." : "Fix the " + count + " fields marked in red to continue.",
    });
  }, []);

  /** Going back is always allowed. Going forward checks every step on the way and stops at the first problem. */
  const goTo = useCallback(
    (target: LaunchStepId) => {
      if (stepIndex(target) > stepIndex(step)) {
        const found = validateLaunchForm(toLaunchInput(form));
        for (const item of LAUNCH_STEPS.slice(0, stepIndex(target))) {
          const here = errorsForStep(found, item.id);
          if (countLaunchErrors(here) > 0) {
            showErrors(here);
            return;
          }
        }
      }
      setErrors({});
      setNote(null);
      if (target === step) return;
      focusNext.current = "heading";
      setStep(target);
    },
    [form, step, showErrors],
  );

  const next = useCallback(() => {
    const following = LAUNCH_STEPS[stepIndex(step) + 1];
    if (following) goTo(following.id);
  }, [step, goTo]);

  const back = useCallback(() => {
    const previous = LAUNCH_STEPS[stepIndex(step) - 1];
    if (previous) goTo(previous.id);
  }, [step, goTo]);

  const reset = useCallback(() => {
    clearLaunchDraft();
    setForm(EMPTY_LAUNCH_FORM);
    setErrors({});
    setNote(null);
    setRestored(false);
    setSetup(null);
    setLaunched(null);
    focusNext.current = "heading";
    setStep("token");
  }, []);

  /** Swaps the form for the "your token is live" panel. Nothing is left to restore after that. */
  const finish = useCallback((result: LaunchedToken) => {
    clearLaunchDraft();
    for (const show of openForms) show(result);
  }, []);

  /** Checks one field when someone leaves it, so a bad link is caught there and not three clicks later. */
  const check = useCallback((field: LaunchField) => {
    // Leaving a field by pressing Continue must not push the button down before the click lands.
    setTimeout(() => {
      const problem = validateLaunchForm(toLaunchInput(latest.current.form))[field];
      if (problem) setErrors((prev) => ({ ...prev, [field]: problem }));
    }, 200);
  }, []);

  return {
    form,
    step,
    errors,
    note,
    restored: restored && !isEmptyForm(form),
    setup,
    launched,
    imageUploading,
    setImageUploading,
    update,
    check,
    setNote,
    showErrors,
    goTo,
    next,
    back,
    reset,
    finish,
  };
}

export type LaunchFormState = ReturnType<typeof useLaunchForm>;
