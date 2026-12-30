import { ghostButton, primaryButton } from "@/components/earn/styles";
import type { LocalProfile } from "@/lib/profile";

const field = "mt-1.5 min-h-11 w-full rounded-lg border border-line px-3 py-2 text-base text-ink sm:min-h-10 sm:text-sm";

export function ProfileEditor({
  profile,
  onChange,
  onSave,
  onCancel,
}: {
  profile: LocalProfile;
  onChange: (next: LocalProfile) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="mt-6 grid gap-4 rounded-xl border border-line bg-card p-4 text-[13px] text-mute sm:grid-cols-2 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <label>
        Name
        <input className={field} value={profile.displayName} maxLength={32} onChange={(e) => onChange({ ...profile, displayName: e.target.value })} />
      </label>
      <label>
        X
        <input className={field} value={profile.xHandle} placeholder="@handle" onChange={(e) => onChange({ ...profile, xHandle: e.target.value })} />
      </label>
      <label>
        About you
        <input className={field} value={profile.bio} maxLength={160} onChange={(e) => onChange({ ...profile, bio: e.target.value })} />
      </label>
      <label>
        Telegram
        <input className={field} value={profile.telegram} placeholder="@username" onChange={(e) => onChange({ ...profile, telegram: e.target.value })} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <button type="submit" className={primaryButton}>Save profile</button>
        <button type="button" className={ghostButton} onClick={onCancel}>Cancel</button>
        <span className="basis-full sm:basis-auto sm:pl-2">Saved in this browser only. Other people do not see it yet.</span>
      </div>
    </form>
  );
}
