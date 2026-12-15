import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);
type Encoding = "br" | "gzip" | "identity";

interface Version {
  signature: string;
  modified: string;
  size: number;
  body?: Promise<Buffer>;
  encoded: Map<Encoding, Promise<Buffer>>;
  lengths: Map<Encoding, number>;
}

function encodingFor(header: string | undefined, compressible: boolean): Encoding | undefined {
  if (!header?.trim()) return "identity";
  const qualities = new Map<string, number>();
  for (const entry of header.toLowerCase().split(",")) {
    const [name, ...parameters] = entry.trim().split(";");
    let quality = 1;
    for (const parameter of parameters) {
      const match = /^\s*q\s*=\s*(.*?)\s*$/.exec(parameter);
      if (match) quality = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(match[1]) ? Number(match[1]) : 0;
    }
    qualities.set(name, quality);
  }
  // Identity is a fallback unless the client explicitly gives it a preference.
  const identity = qualities.get("identity") ?? (qualities.get("*") === 0 ? 0 : 0.0001);
  const candidates: [Encoding, number][] = compressible
    ? [["br", qualities.get("br") ?? qualities.get("*") ?? 0], ["gzip", qualities.get("gzip") ?? qualities.get("*") ?? 0], ["identity", identity]]
    : [["identity", identity]];
  candidates.sort((a, b) => b[1] - a[1]);
  return candidates[0][1] > 0 ? candidates[0][0] : undefined;
}

/** One entry per served filename; each request asynchronously validates its version. */
export class StaticAssets {
  private readonly versions = new Map<string, Version>();

  async serve(request: IncomingMessage, response: ServerResponse, filename: string, mime: string): Promise<void> {
    const info = await stat(filename);
    const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    let version = this.versions.get(filename);
    if (version?.signature !== signature) {
      version = { signature, modified: info.mtime.toUTCString(), size: info.size, encoded: new Map(), lengths: new Map([["identity", info.size]]) };
      this.versions.set(filename, version);
    }
    const compressible = /^(?:text\/|application\/json|image\/svg\+xml)/.test(mime);
    const encoding = encodingFor(request.headers["accept-encoding"], compressible);
    response.setHeader("Vary", "Accept-Encoding");
    response.setHeader("Cache-Control", "public, no-cache");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (!encoding) {
      response.writeHead(406).end();
      return;
    }
    const etag = `"${createHash("sha256").update(`${signature}:${encoding}`).digest("base64url")}"`;
    response.setHeader("Content-Type", mime);
    response.setHeader("ETag", etag);
    response.setHeader("Last-Modified", version.modified);
    if (encoding !== "identity") response.setHeader("Content-Encoding", encoding);
    const match = request.headers["if-none-match"];
    const notModified = match !== undefined
      ? match.split(",").some((value) => value.trim() === "*" || value.trim().replace(/^W\//, "") === etag)
      : request.headers["if-modified-since"] !== undefined && Date.parse(request.headers["if-modified-since"]) >= Date.parse(version.modified);
    if (notModified) {
      response.writeHead(304).end();
      return;
    }
    if (request.method === "HEAD") {
      // A cold HEAD needs only stat; do not read/compress an otherwise unused body.
      const length = version.lengths.get(encoding);
      if (length !== undefined) response.setHeader("Content-Length", length);
      response.writeHead(200).end();
      return;
    }
    const body = await this.contents(filename, version, encoding);
    response.setHeader("Content-Length", body.length);
    response.writeHead(200).end(body);
  }

  private contents(filename: string, version: Version, encoding: Encoding): Promise<Buffer> {
    let encoded = version.encoded.get(encoding);
    if (!encoded) {
      version.body ??= readFile(filename);
      encoded = version.body.then(async (body) => {
        if (encoding === "br") return compressBrotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
        if (encoding === "gzip") return compressGzip(body);
        return body;
      }).then((body) => {
        version.lengths.set(encoding, body.length);
        return body;
      });
      version.encoded.set(encoding, encoded);
      // A transient read/compression failure must not poison this version forever.
      void encoded.catch(() => { if (this.versions.get(filename) === version) this.versions.delete(filename); });
    }
    return encoded;
  }
}
