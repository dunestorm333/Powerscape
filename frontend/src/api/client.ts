import type { ApiErrorDTO } from "@powerscape/shared";
import { CLIENT_ID, CLIENT_ID_HEADER } from "./clientId";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
    /** Machine-readable code of errors the UI reacts to (e.g. "SUBTASKS_CONFLICT"). */
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const hasBody = options.body !== undefined;
  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers: hasBody ? { "Content-Type": "application/json", [CLIENT_ID_HEADER]: CLIENT_ID } : { [CLIENT_ID_HEADER]: CLIENT_ID },
    body: hasBody ? JSON.stringify(options.body) : undefined,
    credentials: "same-origin",
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = data as ApiErrorDTO | null;
    throw new ApiError(res.status, err?.error ?? res.statusText, err?.details, err?.code);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong";
}
