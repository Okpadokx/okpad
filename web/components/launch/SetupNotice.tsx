import { LAUNCH_SETUP_TITLES, type LaunchSetupId } from "@/lib/launchSetup";
import { linkButton } from "./fields";

/** Says what a link from /build changed in the form, and what is still up to the person launching. */
export function SetupNotice({ id, onClear }: { id: LaunchSetupId; onClear: () => void }) {
  return (
    <div role="status" data-testid="launch-setup-notice" className="mt-4 rounded-lg border border-line bg-raised px-3.5 py-3 text-sm leading-relaxed text-mute">
      <p>
        <strong className="font-semibold text-ink">{LAUNCH_SETUP_TITLES[id]} setup is filled in.</strong> That covers the pair, starting market cap, fees and tax. The
        name, ticker and picture are yours to add{id === "creator" ? ", and so is the wallet that gets the fees" : ""}. You can change any of it
        before you launch.
      </p>
      <button type="button" className={linkButton + " mt-1.5"} onClick={onClear}>
        Clear the form
      </button>
    </div>
  );
}
