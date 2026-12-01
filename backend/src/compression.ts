import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { FastifyInstance, FastifyReply } from "fastify";

/**
 * Response compression for the API. JSON is very repetitive, so a big response (a phase canvas
 * with hundreds of tasks is ~300 KiB) shrinks ~10x. The built frontend is compressed once at build
 * time instead (frontend/scripts/compress.mjs) and served with @fastify/static's `preCompressed`.
 *
 * Only whole string or Buffer bodies of a compressible type are touched: streams (the live-update
 * stream, files, images) pass through as they are, and so does anything already encoded.
 */

/** Smaller bodies gain too little to be worth a compressor run. */
export const MIN_COMPRESS_BYTES = 1024;

const COMPRESSIBLE = /^(application\/(json|javascript|xml)|text\/|image\/svg\+xml)/i;

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

/** The encoding to answer with: brotli if the client takes it, else gzip, else none. */
export function pickEncoding(header: string | string[] | undefined): "br" | "gzip" | null {
  if (!header) return null;
  const accepted = new Map<string, number>();
  for (const part of (Array.isArray(header) ? header.join(",") : header).split(",")) {
    const [token, ...params] = part.trim().toLowerCase().split(";");
    if (!token) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    accepted.set(token, q ? Number(q.slice(2)) || 0 : 1);
  }
  const ok = (enc: string) => (accepted.get(enc) ?? accepted.get("*") ?? 0) > 0;
  if (ok("br")) return "br";
  if (ok("gzip")) return "gzip";
  return null;
}

function appendVary(reply: FastifyReply): void {
  const current = reply.getHeader("vary");
  const value = Array.isArray(current) ? current.join(", ") : current === undefined ? "" : String(current);
  if (/(^|,)\s*(accept-encoding|\*)\s*(,|$)/i.test(value)) return;
  reply.header("vary", value ? `${value}, accept-encoding` : "accept-encoding");
}

export function registerCompression(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload) => {
    if (typeof payload !== "string" && !Buffer.isBuffer(payload)) return payload;
    if (reply.hasHeader("content-encoding") || reply.statusCode === 204 || reply.statusCode === 304) return payload;
    const type = reply.getHeader("content-type");
    if (typeof type !== "string" || !COMPRESSIBLE.test(type)) return payload;
    const body = typeof payload === "string" ? Buffer.from(payload) : payload;
    if (body.length < MIN_COMPRESS_BYTES) return payload;
    // The answer depends on the request's Accept-Encoding from here on, compressed or not.
    appendVary(reply);
    const encoding = pickEncoding(request.headers["accept-encoding"]);
    if (!encoding) return payload;
    const compressed =
      encoding === "br"
        ? // Quality 4: most of brotli's gain at a fraction of the default (11)'s time.
          await brotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
        : await gz(body, { level: 6 });
    reply.header("content-encoding", encoding);
    reply.removeHeader("content-length");
    return compressed;
  });
}
