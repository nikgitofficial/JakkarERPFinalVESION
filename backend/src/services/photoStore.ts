import { del, get, put } from "@vercel/blob";
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env";
import { errFields, logger } from "../lib/logger";

export interface StoredPhoto { key: string; url: string | null }
export const UPLOAD_DIR = path.resolve(process.cwd(), "uploads", "timeclock");

/** Trust the file's bytes, not what the client says it is. Only JPEG is accepted from the time clock. */
export const isJpeg = (b: Buffer) => b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/** Vercel Blob when a token is set, otherwise a folder on this server (development). */
export async function storePhoto(name: string, data: Buffer): Promise<StoredPhoto> {
  if (env.BLOB_READ_WRITE_TOKEN) {
    const b = await put(`timeclock/${name}`, data, { access: env.BLOB_ACCESS, contentType: "image/jpeg", addRandomSuffix: true, token: env.BLOB_READ_WRITE_TOKEN });
    return { key: b.pathname, url: b.url };
  }
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const key = `${name.replace(/[^\w.-]/g, "_")}`;
  await fs.writeFile(path.join(UPLOAD_DIR, key), data);
  return { key, url: null };
}

export async function readPhoto(p: { key: string; url: string | null }): Promise<{ data: Buffer; type: string } | null> {
  try {
    if (env.BLOB_READ_WRITE_TOKEN) {
      if (env.BLOB_ACCESS === "private") {
        const r = await get(p.key, { access: "private", token: env.BLOB_READ_WRITE_TOKEN });
        if (!r || r.statusCode !== 200) return null;
        return { data: Buffer.from(await new Response(r.stream).arrayBuffer()), type: r.blob.contentType || "image/jpeg" };
      }
      if (!p.url) return null;
      const r = await fetch(p.url);
      return r.ok ? { data: Buffer.from(await r.arrayBuffer()), type: "image/jpeg" } : null;
    }
    const file = path.join(UPLOAD_DIR, path.basename(p.key));
    return { data: await fs.readFile(file), type: "image/jpeg" };
  } catch (err) {
    logger.warn("could not read time clock photo", { ...errFields(err), key: p.key });
    return null;
  }
}

/** Best effort: failing to clean up must never fail a request. */
export async function deletePhoto(p: { key: string; url: string | null }) {
  try {
    if (env.BLOB_READ_WRITE_TOKEN) await del(env.BLOB_ACCESS === "public" && p.url ? p.url : p.key, { token: env.BLOB_READ_WRITE_TOKEN });
    else await fs.rm(path.join(UPLOAD_DIR, path.basename(p.key)), { force: true });
  } catch (err) { logger.warn("could not delete time clock photo", errFields(err)); }
}
