import type { BackupStatusDTO } from "@powerscape/shared";
import { DatabaseBackup } from "lucide-react";
import { errorMessage } from "../../api/client";
import { useBackups, useRunBackup } from "../../queries/useBackups";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button } from "../shared/ui";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * Settings > Backups (admins only): whether scheduled backups are on, the schedule, how many are
 * kept, the last run's result and the backups on the volume. "Back up now" starts a run. Restoring,
 * downloading and deleting stay outside the app (see the README).
 */
export function BackupsSection() {
  const { data, error } = useBackups();
  const run = useRunBackup();
  const toast = useUiStore((s) => s.toast);

  return (
    <section id="backups" className="card scroll-mt-6 space-y-3">
      <div>
        <h2 className="font-semibold">Backups</h2>
        <p className="text-xs text-zinc-500">
          Each backup is a zipped database dump and a zipped copy of the attachments, kept on the backup volume. Restoring is done by hand
          (see the README).
        </p>
      </div>
      {error && !data && <p className="text-sm text-rose-300">{errorMessage(error)}</p>}
      {data && <BackupsBody data={data} starting={run.isPending} onRun={() => run.mutate(undefined, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })} />}
    </section>
  );
}

function BackupsBody({ data, starting, onRun }: { data: BackupStatusDTO; starting: boolean; onRun: () => void }) {
  const last = data.lastRun;
  return (
    <>
      <dl className="grid grid-cols-[140px_1fr] gap-y-1.5">
        <dt className="text-zinc-500">Scheduled backups</dt>
        <dd>{data.enabled ? <Badge tone="emerald">On</Badge> : <Badge>Off</Badge>}</dd>
        <dt className="text-zinc-500">Schedule</dt>
        <dd>
          <code className="text-xs">{data.schedule}</code> <span className="text-xs text-zinc-500">({data.timeZone})</span>
        </dd>
        <dt className="text-zinc-500">Kept</dt>
        <dd>The newest {data.keep}</dd>
        <dt className="text-zinc-500">Next scheduled run</dt>
        <dd>{data.nextRun ? formatDateTime(data.nextRun) : "None: scheduled backups are off"}</dd>
        <dt className="text-zinc-500">Last run</dt>
        <dd data-testid="last-backup">
          {data.running ? (
            "Running now…"
          ) : !last ? (
            "No backup has run yet"
          ) : last.ok ? (
            <span className="text-emerald-300">
              Succeeded {formatDateTime(last.finishedAt)} in {formatDuration(last.durationMs)}
            </span>
          ) : (
            <span className="text-rose-300">
              Failed {formatDateTime(last.finishedAt)} after {formatDuration(last.durationMs)}: {last.error}
            </span>
          )}
        </dd>
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" className="py-2" disabled={starting || data.running || !data.writable} onClick={onRun}>
          <DatabaseBackup size={14} /> {starting || data.running ? "Backing up…" : "Back up now"}
        </Button>
        {!data.writable && <span className="text-xs text-amber-200">The backup folder {data.directory} can't be written to.</span>}
      </div>
      <div>
        <h3 className="label">Kept backups</h3>
        {data.backups.length === 0 ? (
          <p className="text-xs text-zinc-500">No backups yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {data.backups.map((b) => (
              <li key={b.createdAt} className="py-2">
                <div className="font-medium">{formatDateTime(b.createdAt)}</div>
                <ul className="text-xs text-zinc-400">
                  {b.files.map((f) => (
                    <li key={f.name} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate" title={f.name}>
                        {f.name}
                      </span>
                      <span className="shrink-0">{formatSize(f.sizeBytes)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
