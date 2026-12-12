import { Check, Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { errorMessage } from "../../api/client";
import { MAX_API_KEYS } from "@powerscape/shared";
import type { ApiKeyCreatedDTO, ApiKeyDTO, CreateApiKeyInput } from "../../api/endpoints";
import { useApiKeys, useCreateApiKey, useRevokeApiKey } from "../../queries/useApiKeys";
import { useAppName } from "../../queries/useAppConfig";
import { useUiStore } from "../../stores/uiStore";
import { Badge, Button, ConfirmDialog, ErrorText, Field, Modal, Switch } from "../shared/ui";

/** How many active keys a user may hold; the backend enforces the same limit. */
export { MAX_API_KEYS };

const EXPIRY_OPTIONS: { value: CreateApiKeyInput["expiresInDays"]; label: string }[] = [
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "365 days" },
  { value: null, label: "Never" },
];

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * The MCP client config a user pastes into their assistant, with the key left as a placeholder
 * unless given. An HTTPS endpoint (the instance sits behind a proxy) is bridged through
 * mcp-remote for clients that only start local servers; the header travels in an env var so the
 * token is never split as a command-line argument.
 */
export function mcpConfigSnippet(url: string, token = "<your key>"): string {
  const server = url.startsWith("https:")
    ? {
        command: "npx",
        args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
        env: { AUTH_HEADER: `Bearer ${token}` },
      }
    : { type: "http", url, headers: { Authorization: `Bearer ${token}` } };
  return JSON.stringify({ mcpServers: { powerscape: server } }, null, 2);
}

/** A Copy button that says "Copied" once the text is on the clipboard. `label` names what it copies. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      aria-label={copied ? `${label} copied` : label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/** A read-only, labelled value (a key, a URL) with a Copy button beside it. */
function CopyField({ label, value, copyLabel }: { label: string; value: string; copyLabel: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex gap-2">
        <input id={id} readOnly className="input font-mono text-xs" value={value} onFocus={(e) => e.target.select()} />
        <CopyButton text={value} label={copyLabel} />
      </div>
    </div>
  );
}

/**
 * Profile > API keys: the user's personal keys for the MCP server. Lists the active
 * keys with Create key and per-key Revoke, and below them how to point an MCP client at Powerscape.
 * A new key's full token is shown once, in the create dialog, and is gone when the dialog closes.
 */
export function ApiKeysSection() {
  const appName = useAppName();
  const { data: keys = [], isLoading, error } = useApiKeys();
  const revoke = useRevokeApiKey();
  const toast = useUiStore((s) => s.toast);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyDTO | null>(null);
  const atLimit = keys.length >= MAX_API_KEYS;
  const mcpUrl = `${window.location.origin}/mcp`;

  function confirmRevoke() {
    if (!revoking) return;
    const key = revoking;
    revoke.mutate(key.id, {
      onSuccess: () => {
        setRevoking(null);
        toast({ message: `Revoked "${key.name}".` });
      },
      onError: (err) => {
        setRevoking(null);
        toast({ message: errorMessage(err), tone: "error" });
      },
    });
  }

  return (
    <section className="card space-y-4" aria-labelledby="api-keys-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="api-keys-heading" className="font-semibold">
            API keys
          </h2>
          <p className="text-xs text-zinc-500">
            Let an AI assistant or other MCP client use {appName} as you. A key can do anything you can except admin
            actions and deleting; a read-only key can only view.
          </p>
        </div>
        <Button variant="primary" disabled={atLimit} onClick={() => setCreating(true)}>
          <Plus size={14} /> Create key
        </Button>
      </div>
      {atLimit && (
        <p className="text-xs text-amber-300">
          You've reached the limit of {MAX_API_KEYS} active keys.
        </p>
      )}
      <ErrorText error={error} />
      {isLoading ? (
        <p className="text-sm text-zinc-500">Loading keys…</p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-zinc-500">No API keys yet.</p>
      ) : (
        <ul aria-label="API keys" className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <KeyRound size={14} className="shrink-0 text-zinc-500" aria-hidden />
                  <span className="truncate font-medium">{k.name}</span>
                  <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-300">{k.prefix}…</code>
                  {k.readOnly && <Badge tone="amber">Read only</Badge>}
                </div>
                <p className="text-xs text-zinc-500">
                  Created {formatTimestamp(k.createdAt)} · Last used {k.lastUsedAt ? formatTimestamp(k.lastUsedAt) : "Never"} ·{" "}
                  {k.expiresAt ? `Expires ${formatTimestamp(k.expiresAt)}` : "Never expires"}
                </p>
              </div>
              <Button variant="ghost" aria-label={`Revoke ${k.name}`} onClick={() => setRevoking(k)}>
                <Trash2 size={14} /> Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
      <McpSetup url={mcpUrl} />
      <CreateApiKeyDialog open={creating} onClose={() => setCreating(false)} />
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke API key?"
        message={`"${revoking?.name ?? ""}" stops working at once for any client using it. This can't be undone.`}
        confirmLabel="Revoke key"
        danger
        busy={revoke.isPending}
        onConfirm={confirmRevoke}
        onCancel={() => setRevoking(null)}
      />
    </section>
  );
}

/** How to connect an MCP client: the endpoint and a config snippet to paste. */
function McpSetup({ url }: { url: string }) {
  const appName = useAppName();
  const snippet = mcpConfigSnippet(url);
  const proxied = url.startsWith("https:");
  return (
    <div className="space-y-3 border-t border-zinc-800 pt-4">
      <h3 className="text-sm font-semibold">Connect an MCP client</h3>
      <p className="text-xs text-zinc-500">
        {proxied
          ? "This instance is routed through a proxy (HTTPS), so the snippet connects through the mcp-remote bridge, which needs Node.js. "
          : `Add ${appName} as an HTTP MCP server at this endpoint, sending your key as a bearer token. `}
        In clients that read an <code className="font-mono">mcpServers</code> config, paste the snippet and replace{" "}
        <code className="font-mono">&lt;your key&gt;</code>.
      </p>
      <CopyField label="MCP endpoint" value={url} copyLabel="Copy MCP endpoint" />
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="label mb-0" id="mcp-config-label">
            Client config
          </span>
          <CopyButton text={snippet} label="Copy client config" />
        </div>
        <pre
          aria-labelledby="mcp-config-label"
          className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 font-mono text-xs text-zinc-300"
        >
          {snippet}
        </pre>
      </div>
    </div>
  );
}

/**
 * Asks for a name, an expiry and the Read only switch, then shows the new key's token once with a
 * Copy button. Closing the dialog throws the token away.
 */
function CreateApiKeyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateApiKey();
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<CreateApiKeyInput["expiresInDays"]>(90);
  const [readOnly, setReadOnly] = useState(false);
  const [created, setCreated] = useState<ApiKeyCreatedDTO | null>(null);

  function close() {
    setName("");
    setExpiresInDays(90);
    setReadOnly(false);
    setCreated(null);
    create.reset();
    onClose();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    create.mutate({ name: trimmed, expiresInDays, readOnly }, { onSuccess: (result) => setCreated(result) });
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => !next && close()}
      title={created ? "Your new API key" : "Create API key"}
      wide={created !== null}
    >
      {created ? (
        <div className="space-y-4">
          <p role="alert" className="rounded-md border border-amber-900/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
            Copy this key now. It won't be shown again.
          </p>
          <CopyField label={`Key "${created.key.name}"`} value={created.token} copyLabel="Copy key" />
          <CopyField label="MCP endpoint" value={created.mcpUrl} copyLabel="Copy MCP endpoint" />
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="label mb-0" id="mcp-new-config-label">
                Client config with this key
              </span>
              <CopyButton text={mcpConfigSnippet(created.mcpUrl, created.token)} label="Copy client config with key" />
            </div>
            <pre
              aria-labelledby="mcp-new-config-label"
              className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 font-mono text-xs text-zinc-300"
            >
              {mcpConfigSnippet(created.mcpUrl, created.token)}
            </pre>
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name" hint="What uses this key, e.g. “Claude on my laptop”.">
            <input
              className="input"
              required
              maxLength={80}
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Expires after">
            <select
              className="input"
              value={expiresInDays === null ? "never" : String(expiresInDays)}
              onChange={(e) =>
                setExpiresInDays(e.target.value === "never" ? null : (Number(e.target.value) as 30 | 90 | 365))
              }
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.label} value={o.value === null ? "never" : String(o.value)}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="space-y-1">
            <Switch label="Read only" checked={readOnly} onChange={setReadOnly} />
            <p className="text-xs text-zinc-500">A read-only key can look things up but change nothing.</p>
          </div>
          <ErrorText error={create.error} />
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={create.isPending || !name.trim()}>
              {create.isPending ? "Creating…" : "Create key"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
