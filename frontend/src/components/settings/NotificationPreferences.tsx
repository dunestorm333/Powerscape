import {
  NOTIFICATION_HOUR_CHOICES,
  notificationEmailKey,
  type NotificationSettings,
  type NotificationSettingsEdit,
  type NotificationSettingsPatch,
} from "@powerscape/shared";
import { useEffect, useState } from "react";
import { errorMessage } from "../../api/client";
import {
  browserPermission,
  requestBrowserPermission,
  sendTestBrowserNotification,
  type BrowserPermission,
  type TestResult,
} from "../../lib/browserNotifications";
import { hoursLabel, NOTIFICATION_GROUPS } from "../../lib/notificationPrefs";
import { useMe, useUpdateProfile } from "../../queries/useAuth";
import {
  useNotificationTemplate,
  useUpdateNotificationTemplate,
} from "../../queries/useNotificationTemplate";
import { useWorkspaceSettings } from "../../queries/useWorkspaceSettings";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button, Switch } from "../shared/ui";

/** The browser's notification permission, kept current if the user changes it in the browser's own UI. */
export function useBrowserPermission(): [
  BrowserPermission,
  () => Promise<BrowserPermission>,
  () => void,
] {
  const [permission, setPermission] =
    useState<BrowserPermission>(browserPermission);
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
  return [
    permission,
    async () => {
      const next = await requestBrowserPermission();
      setPermission(next);
      return next;
    },
    () => setPermission(browserPermission()),
  ];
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
  const onError = (err: unknown) =>
    toast({ message: errorMessage(err), tone: "error" });
  return {
    settings: me.notificationSettings,
    changed: me.notificationOverrides,
    save: (notificationSettings) =>
      update.mutate({ notificationSettings }, { onError }),
    resetAll: () =>
      update.mutate({ resetNotificationSettings: true }, { onError }),
    pending: update.isPending,
  };
}

function useTemplateSource(): Source | null {
  const { data } = useNotificationTemplate();
  const update = useUpdateNotificationTemplate();
  const toast = useUiStore((s) => s.toast);
  const onError = (err: unknown) =>
    toast({ message: errorMessage(err), tone: "error" });
  if (!data) return null;
  return {
    settings: data.settings,
    changed: data.customised,
    save: (edit) => update.mutate(edit, { onError }),
    resetAll: () =>
      update.mutate(
        Object.fromEntries(
          Object.keys(data.customised).map((k) => [k, null]),
        ) as NotificationSettingsEdit,
        { onError },
      ),
    pending: update.isPending,
  };
}

/**
 * The notification switches and lead times, once. Settings > Notifications renders it in
 * `template` mode (the workspace default for new users) and the Profile page in `user` mode (the
 * template's values until the user changes one; a changed setting is marked and can be reset).
 * Each row has In-app and Email switches; In-app covers the header tray and a browser notification.
 */
export function NotificationPreferences({
  mode,
}: {
  mode: NotificationPreferencesMode;
}) {
  return mode === "user" ? <UserPreferences /> : <TemplatePreferences />;
}

function UserPreferences() {
  return <PreferencesList mode="user" source={useUserSource()} />;
}

/** Only system admins read the template, so its query runs only for this mode. */
function TemplatePreferences() {
  const source = useTemplateSource();
  if (!source)
    return (
      <section id="notifications" className="card scroll-mt-6 text-zinc-500">
        Loading…
      </section>
    );
  return <PreferencesList mode="template" source={source} />;
}

function PreferencesList({
  mode,
  source,
}: {
  mode: NotificationPreferencesMode;
  source: Source;
}) {
  const me = useMe();
  const emailOn = useWorkspaceSettings().data?.emailNotifications ?? true;
  const [permission, askPermission, syncPermission] = useBrowserPermission();
  const { settings, changed, save, resetAll, pending } = source;
  const isUser = mode === "user";

  // Only a user's own delivery is limited by mail setup, the workspace's email switch and the browser.
  const emailBlocker = !isUser
    ? null
    : !me.mailConfigured
      ? "no-mail"
      : !emailOn
        ? "master-off"
        : null;

  const reset = (keys: string[]) =>
    save(
      Object.fromEntries(
        keys.map((k) => [k, null]),
      ) as NotificationSettingsEdit,
    );
  const changedCount = Object.keys(changed).length;
  const isChanged = (key: string) => key in changed;

  return (
    <section id="notifications" className="card scroll-mt-6 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-56 flex-1">
          <h2 className="font-semibold">Notifications</h2>
          <p className="text-xs text-zinc-500">
            {isUser
              ? "Saved to your account. Each notification can reach you in the app (the header tray and a browser notification) and by email. A setting shows the workspace default until you change it. Tasks notify their owner and subscribers once their reminder is set; a task without a reminder never does."
              : "The default for the whole workspace. New users start with these, and so does anyone who hasn't changed a setting themselves; settings people changed for themselves are never rewritten."}
          </p>
        </div>
        <Button
          variant="ghost"
          disabled={changedCount === 0 || pending}
          onClick={resetAll}
        >
          Reset all to default
        </Button>
      </div>
      {emailBlocker === "no-mail" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
          Email isn't set up for this workspace.
        </p>
      )}
      {emailBlocker === "master-off" && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
          Email notifications are turned off for this workspace.
        </p>
      )}
      {isUser && (
        <BrowserPermissionNote
          permission={permission}
          onAsk={askPermission}
          onSync={syncPermission}
        />
      )}
      {NOTIFICATION_GROUPS.map(({ heading, rows }) => (
        <div key={heading}>
          <div className={`${ROW_GRID} items-end border-b border-zinc-800 pb-1`}>
            <h3 className="label mb-0">{heading}</h3>
            {/* Column headings for sighted users; each switch carries its full name. */}
            <span aria-hidden />
            <span aria-hidden className="text-center text-xs text-zinc-500">
              In-app
            </span>
            <span
              aria-hidden
              className={`text-center text-xs text-zinc-500 ${emailBlocker ? "opacity-50" : ""}`}
            >
              Email
            </span>
            <span aria-hidden />
          </div>
          <ul className="divide-y divide-zinc-800">
            {rows.map(({ key, label, hint, hours }) => {
              const emailKey = notificationEmailKey(key);
              const keys = hours ? [key, emailKey, hours.key] : [key, emailKey];
              const rowChanged = keys.some(isChanged);
              const anyOn =
                settings[key] || (!emailBlocker && settings[emailKey]);
              return (
                <li
                  key={key}
                  data-changed={rowChanged || undefined}
                  className={`${ROW_GRID} py-2`}
                >
                  <div className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {label}
                      {rowChanged && (
                        <Badge tone="indigo">
                          {isUser ? "Changed" : "Customised"}
                        </Badge>
                      )}
                    </span>
                    <span className="block text-xs text-zinc-500">{hint}</span>
                  </div>
                  {hours ? (
                    <label className="flex items-center justify-end gap-2 text-xs text-zinc-400">
                      {hours.label}
                      <select
                        className="input w-auto py-1 text-xs"
                        disabled={!anyOn}
                        value={settings[hours.key]}
                        onChange={(e) =>
                          save({ [hours.key]: Number(e.target.value) })
                        }
                      >
                        {[
                          ...new Set([
                            ...NOTIFICATION_HOUR_CHOICES,
                            settings[hours.key],
                          ]),
                        ]
                          .sort((a, b) => a - b)
                          .map((h) => (
                            <option key={h} value={h}>
                              {hoursLabel(h)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : (
                    <span aria-hidden />
                  )}
                  <>
                    <span className="flex justify-center">
                      <Switch
                        label={`${label} — in-app`}
                        hideLabel
                        checked={settings[key]}
                        onChange={(on) => save({ [key]: on })}
                      />
                    </span>
                    <span className="flex justify-center">
                      <Switch
                        label={`${label} — email`}
                        hideLabel
                        checked={settings[emailKey]}
                        disabled={emailBlocker !== null}
                        title={
                          emailBlocker === "no-mail"
                            ? "Email isn't set up for this workspace"
                            : emailBlocker === "master-off"
                              ? "Email notifications are turned off for this workspace"
                              : undefined
                        }
                        onChange={(on) => save({ [emailKey]: on })}
                      />
                    </span>
                  </>
                  <Button
                    variant="ghost"
                    className="w-full text-xs"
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

const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_15rem_3rem_3rem_7.5rem] items-center gap-x-3";

/** The Profile page's permission prompt and test button: the only place the browser is asked, and only on a click. */
function BrowserPermissionNote({
  permission,
  onAsk,
  onSync,
}: {
  permission: BrowserPermission;
  onAsk: () => Promise<BrowserPermission>;
  onSync: () => void;
}) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const box =
    "rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400";
  const message =
    permission === "granted"
      ? "Browser notifications are allowed: a notification that reaches you in the app also appears as a system notification, while Powerscape is open in a tab."
      : permission === "denied"
        ? "Notifications are blocked in this browser, so they only appear in the header tray. Allow them for this site in your browser's settings."
        : permission === "unsupported"
          ? "This browser can't show notifications, so they only appear in the header tray."
          : "Allow this browser to show notifications. A notification that reaches you in the app then also appears as a system notification, while Powerscape is open in a tab.";
  const feedback =
    result === "sent"
      ? "Test notification sent."
      : result === "denied"
        ? "Notifications are blocked in this browser. Allow them for this site in your browser's settings."
        : result === "unsupported"
          ? "This browser can't show notifications."
          : result === "failed"
            ? "The browser couldn't show the notification."
            : null;
  const test = async () => {
    setTesting(true);
    try {
      setResult(await sendTestBrowserNotification());
      onSync();
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className={`${box} space-y-2`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-56 flex-1">{message}</span>
        <div className="flex flex-wrap gap-2">
          {permission === "default" && (
            <Button variant="primary" onClick={() => void onAsk()}>
              Allow browser notifications
            </Button>
          )}
          <Button
            disabled={testing || permission === "unsupported"}
            onClick={() => void test()}
          >
            Send test browser notification
          </Button>
        </div>
      </div>
      {feedback && (
        <p role="status" className="text-zinc-300">
          {feedback}
        </p>
      )}
    </div>
  );
}
