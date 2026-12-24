import { createClient } from "@supabase/supabase-js";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { type NextRequest } from "next/server";
import sharp from "sharp";
import { checkAdmin } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * Product photos for the IMAGES field in the product panel.
 *
 *   JSON { action: "sign", folder, name }   → signed upload URL. The browser
 *        converts the photo to WebP itself and uploads straight to Storage,
 *        so big PNGs never pass through this function (Vercel's 4.5 MB limit).
 *   JSON { action: "import", folder, url }  → download an outside image,
 *        convert to WebP, store it.
 *   multipart { file, folder }              → convert to WebP here (fallback
 *        for browsers that can't encode WebP), store it.
 *
 * Every answer is { publicUrl } (plus { path, token } for "sign").
 * Files land in the `products` bucket under <folder>/ (the product slug).
 */

const BUCKET = "products";
const MAX_SIDE = 2000;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function clean(s: string, fallback: string): string {
  const out = s
    .toLowerCase()
    .replace(/\.[^/.]+$/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return out || fallback;
}

/** "kd-19/real" → each segment cleaned; at most 2 levels. */
function cleanFolder(folder: string): string {
  const parts = folder
    .split("/")
    .map((p) => clean(p, ""))
    .filter(Boolean)
    .slice(0, 2);
  return parts.length ? parts.join("/") : "draft";
}

/** <folder>/<name>-<time><rand>.webp, unique so nothing is ever overwritten. */
function makePath(folder: string, name: string): string {
  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return `${cleanFolder(folder)}/${clean(name, "image")}-${stamp}.webp`;
}

async function toWebp(input: Buffer): Promise<Buffer> {
  return sharp(input)
    .rotate() // apply EXIF orientation
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 90 })
    .toBuffer();
}

async function store(path: string, webp: Buffer): Promise<string> {
  const sb = serviceClient();
  const { error } = await sb.storage
    .from(BUCKET)
    .upload(path, webp, { contentType: "image/webp", upsert: false });
  if (error) throw new Error(`STORAGE: ${error.message}`);
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

function isPrivateAddress(ip: string): boolean {
  if (ip === "::1" || ip === "::" || ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) !== 4) return false;
  const [a, b] = v4.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("NOT_A_LINK");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("ONLY_HTTP_LINKS");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) throw new Error("PRIVATE_HOST");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.some((a) => isPrivateAddress(a.address))) throw new Error("PRIVATE_HOST");
  return url;
}

/** Fetch with redirects checked one by one, a size cap and a timeout. */
async function download(raw: string): Promise<Buffer> {
  let current = raw;
  for (let hop = 0; hop < 4; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "Mozilla/5.0 MTL-ControlRoom", Accept: "image/*" },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) throw new Error(`HTTP_${res.status}`);
      current = new URL(next, url).toString();
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP_${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) throw new Error("LINK_IS_NOT_AN_IMAGE");
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_IMPORT_BYTES) throw new Error("IMAGE_TOO_BIG");

    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_IMPORT_BYTES) {
        await reader.cancel();
        throw new Error("IMAGE_TOO_BIG");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
  throw new Error("TOO_MANY_REDIRECTS");
}

export async function POST(request: NextRequest) {
  const { isAdmin } = await checkAdmin();
  if (!isAdmin) return json({ error: "UNAUTHORIZED" }, 401);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "SUPABASE_SERVICE_ROLE_KEY is not configured" }, 500);
  }

  try {
    const type = request.headers.get("content-type") ?? "";

    if (type.startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File) || !file.type.startsWith("image/")) {
        return json({ error: "FILE_IS_NOT_AN_IMAGE" }, 400);
      }
      const webp = await toWebp(Buffer.from(await file.arrayBuffer()));
      const folder = String(form.get("folder") ?? "");
      return json({ publicUrl: await store(makePath(folder, file.name), webp) });
    }

    const body = (await request.json()) as {
      action?: string;
      folder?: string;
      name?: string;
      url?: string;
    };
    const folder = body.folder ?? "";

    if (body.action === "sign") {
      const path = makePath(folder, body.name ?? "image");
      const sb = serviceClient();
      const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new Error(`STORAGE: ${error?.message ?? "no signed url"}`);
      const publicUrl = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      return json({ path: data.path, token: data.token, publicUrl });
    }

    if (body.action === "import") {
      const raw = (body.url ?? "").trim();
      // Already one of ours: keep the link, don't store a second copy.
      const own = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${BUCKET}/`;
      if (raw.startsWith(own)) return json({ publicUrl: raw });
      const webp = await toWebp(await download(raw));
      const name = new URL(raw).pathname.split("/").pop() || "import";
      return json({ publicUrl: await store(makePath(folder, name), webp) });
    }

    return json({ error: "UNKNOWN_ACTION" }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[product-image]", err);
    return json({ error: msg }, 500);
  }
}
