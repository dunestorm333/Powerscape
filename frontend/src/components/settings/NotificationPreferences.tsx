import {
  NOTIFICATION_HOUR_CHOICES,
  notificationBrowserKey,
  notificationEmailKey,
  type NotificationSettings,
  type NotificationSettingsEdit,
  type NotificationSettingsPatch,
} from "@powerscape/shared";
import { useEffect, useState } from "react";
import { errorMessage } from "../../api/client";
import { browserPermission, requestBrowserPermission, type BrowserPermission } from "../../lib/browserNotifications";
import { hoursLabel, NOTIFICATION_GROUPS } from "../../lib/notificationPrefs";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import { useNotificationTemplate, useUpdateNotificationTemplate } from "../../queries/useNotificationTemplate";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button, Switch } from "../shared/ui";

/** The browser's notification permission, kept current if the user changes it in the browser's own UI. */
export function useBrowserPermission(): [BrowserPermission, () => Promise<void>] {
  const [permission, setPermission] = useState<BrowserPermission>(browserPermission);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    const sync = () => setPermission(browserPermission());
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((s) => {
        status = s;
        s.addEventListener("change", sync);
      })
      .catch(() => undefined);
    return () => status?.removeEventListener("change", sync);
  }, []);
  return [permission, async () => setPermission(await requestBrowserPermission())];
}

/** What a preferences list edits: the workspace template, or the signed-in user's own copy of it. */
export type NotificationPreferencesMode = "template" | "user";

interface Source {
  /** The values shown. */
  settings: NotificationSettings;
  /** Keys changed from the default (the template for a user, the built-ins for the template). */
  changed: NotificationSettingsPatch;
  save: (edit: NotificationSettingsEdit) => void;
  resetAll: () => void;
  pending: boolean;
}

function useUserSource(): Source {
  const me = useMe();
  const update = useUpdateProfile();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  return {
    settings: me.notificationSettings,
    changed: me.notificationOverrides,
    save: (notificationSettings) => update.mutate({ notificationSettings }, { onError }),
    resetAll: () => update.mutate({ resetNotificationSettings: true }, { onError }),
    pending: update.isPending,
  };
}

function useTemplateSource(): Source | null {
  const { data } = useNotificationTemplate();
  const update = useUpdateNotificationTemplate();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  if (!data) return null;
  return {
    settings: data.settings,
    changed: data.customised,
    save: (edit) => update.mutate(edit, { onError }),
    resetAll: () => update.mutate(Object.fromEntries(Object.keys(data.customised).map((k) => [k, null])) as NotificationSettingsEdit, { onError }),
    pending: update.isPending,
  };
}

/**
 * The notification switches and lead times, once. Settings > Notifications renders it in
 * `template` mode (the workspace default for new users) and the Profile page in `user` mode (the
 * template's values until the user changes one; a changed setting is marked and can be reset).
 * Each row has In-app, Email and Browser switches.
 */
export function NotificationPreferences({ mode }: { mode: NotificationPreferencesMode }) {
  return mode === "user" ? <UserPreferences /> : <TemplatePreferences />;
}

function UserPreferences() {
  return <PreferencesList mode="user" source={useUserSource()} />;
}

/** Only system admins read the template, so its query runs only for this mode. */
function TemplatePreferences() {
  const source = useTemplateSource();
  if (!source) return <section id="notifications" className="card scroll-mt-6 text-zinc-500">Loading…</section>;
  return <PreferencesList mode="template" source={source} />;
}

function PreferencesList({ mode, source }: { mode: NotificationPreferencesMode; source: Source }) {
  const me = useMe();
  const [permission, askPermission] = useBrowserPermission();
  const { settings, changed, save, resetAll, pending } = source;
  const isUser = mode === "user";

  // Only a user's own delivery is limited by mail setup, the master switch and the browser.
  const emailBlocker = !isUser ? null : !me.mailConfigured ? "no-mail" : !me.emailNotifications ? "master-off" : null;
  const browserBlocker = !isUser ? null : permission === "denied" ? "denied" : permission === "unsupported" ? "unsupported" : null;
  const browserTitle = browserBlocker === "denied" ? "Notifications are blocked in this browser" : browserBlocker === "unsupported" ? "This browser can't show notifications" : undefined;

  const reset = (keys: string[]) => save(Object.fromEntries(keys.map((k) => [k, null])) as NotificationSettingsEdit);
  const changedCount = Object.keys(changed).length;
  const isChanged = (key: string) => key in changed;

  return (
    <section id="notifications" className="card scroll-mt-6 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-56 flex-1">
          <h2 className="font-semibold">Notifications</h2>
          <p className="text-xs text-zinc-500">
            {isUser
              ? "Saved to your account. Each notification can reach you in the app, by email, in a browser notification, or any mix. A setting shows the workspace default until you change it. Tasks notify their owner and subscribers once their reminder is set; a task without a reminder never does."
              : "The default for the whole workspace. New users start with these, and so does anyone who hasn't changed a setting themselves; settings people changed for themselves are never rewritten."}
          </p>
        </div>
        <Button variant="ghost" disabled={changedCount === 0 || pending} onClick={resetAll}>
          Reset all to default
        </Button>
      </div>
      {emailBlocker === "no-mail" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">Email isn't set up for this workspace.</p>
      )}
      {emailBlocker === "master-off" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
          Email is off in your profile. Turn on "Email notifications" above to use the Email column.
        </p>
      )}
      {isUser && <BrowserPermissionNote permission={permission} onAsk={askPermission} />}
      {NOTIFICATION_GROUPS.map(({ heading, rows }) => (
        <div key={heading}>
          <div className="flex items-end justify-between gap-3 border-b border-zinc-800 pb-1">
            <h3 className="label mb-0">{heading}</h3>
            {/* Column headings for sighted users; each switch carries its full name. */}
            <div aria-hidden className="flex gap-3 text-xs text-zinc-500">
              <span className="w-12 text-center">In-app</span>
              <span className={`w-12 text-center ${emailBlocker ? "opacity-50" : ""}`}>Email</span>
              <span className={`w-12 text-center ${browserBlocker ? "opacity-50" : ""}`}>Browser</span>
            </div>
          </div>
          <ul className="divide-y divide-zinc-800">
            {rows.map(({ key, label, hint, hours }) => {
              const emailKey = notificationEmailKey(key);
              const browserKey = notificationBrowserKey(key);
              const keys = hours ? [key, emailKey, browserKey, hours.key] : [key, emailKey, browserKey];
              const rowChanged = keys.some(isChanged);
              const anyOn = settings[key] || (!emailBlocker && settings[emailKey]) || (!browserBlocker && settings[browserKey]);
              return (
                <li key={key} data-changed={rowChanged || undefined} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="min-w-56 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {label}
                      {rowChanged && <Badge tone="indigo">{isUser ? "Changed" : "Customised"}</Badge>}
                    </span>
                    <span className="block text-xs text-zinc-500">{hint}</span>
                  </div>
                  {hours && (
                    <label className="flex items-center gap-2 text-xs text-zinc-400">
                      {hours.label}
                      <select
                        className="input w-auto py-1 text-xs"
                        disabled={!anyOn}
                        value={settings[hours.key]}
                        onChange={(e) => save({ [hours.key]: Number(e.target.value) })}
                      >
                        {[...new Set([...NOTIFICATION_HOUR_CHOICES, settings[hours.key]])]
                          .sort((a, b) => a - b)
                          .map((h) => (
                            <option key={h} value={h}>
                              {hoursLabel(h)}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <div className="flex gap-3">
                    <span className="flex w-12 justify-center">
                      <Switch label={`${label} — in-app`} hideLabel checked={settings[key]} onChange={(on) => save({ [key]: on })} />
                    </span>
                    <span className="flex w-12 justify-center">
                      <Switch
                        label={`${label} — email`}
                        hideLabel
                        checked={settings[emailKey]}
                        disabled={emailBlocker !== null}
                        title={
                          emailBlocker === "no-mail"
                            ? "Email isn't set up for this workspace"
                            : emailBlocker === "master-off"
                              ? "Email is off in your profile"
                              : undefined
                        }
                        onChange={(on) => save({ [emailKey]: on })}
                      />
                    </span>
                    <span className="flex w-12 justify-center">
                      <Switch
                        label={`${label} — browser`}
                        hideLabel
                        checked={settings[browserKey]}
                        disabled={browserBlocker !== null}
                        title={browserTitle}
                        onChange={(on) => save({ [browserKey]: on })}
                      />
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    className="w-[7.5rem] text-xs"
                    disabled={!rowChanged || pending}
                    aria-label={`Reset ${label} to default`}
                    onClick={() => reset(keys)}
                  >
                    Reset to default
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The Profile page's permission prompt: the only place the browser is asked, and only on a click. */
function BrowserPermissionNote({ permission, onAsk }: { permission: BrowserPermission; onAsk: () => Promise<void> }) {
  const box = "rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400";
  if (permission === "granted") return <p className={box}>Browser notifications are allowed. They appear only while Powerscape is open in a tab.</p>;
  if (permission === "denied")
    return (
      <p className={box}>
        Notifications are blocked in this browser, so the Browser switches are off-limits. Allow them for this site in your browser's
        settings.
      </p>
    );
  if (permission === "unsupported") return <p className={box}>This browser can't show notifications.</p>;
  return (
    <div className={`${box} flex flex-wrap items-center justify-between gap-2`}>
      <span>Allow this browser to show notifications. They appear only while Powerscape is open in a tab.</span>
      <Button variant="primary" onClick={() => void onAsk()}>
        Allow browser notifications
      </Button>
    </div>
  );
}
