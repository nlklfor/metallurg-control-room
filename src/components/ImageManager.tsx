"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";

/**
 * IMAGES field of the product panel. Photos come in already finished (cut out
 * in MTL Photo Studio): drop files or the studio's ZIP, paste with Ctrl+V, or
 * paste an outside link. Each one becomes WebP in the `products` bucket under
 * <folder>/ and its public URL is appended to `value`. Batches are sorted by
 * file name, so kd-19-01 … kd-19-06 keep the studio's order; the first image
 * is the cover. Drag thumbnails to reorder.
 */

type Pending = {
  id: string;
  label: string;
  preview?: string;
  status: "waiting" | "working" | "error";
  error?: string;
};

type Job = { id: string; file?: File; url?: string };

const MAX_SIDE = 2000;
const SERVER_LIMIT = 4 * 1024 * 1024; // Vercel body limit, with margin
const IMAGE_EXT = /\.(png|jpe?g|webp|avif|gif)$/i;

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

async function api(body: unknown): Promise<Record<string, string>> {
  const res = await fetch("/api/admin/product-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok || data.error) throw new Error(data.error ?? `HTTP_${res.status}`);
  return data;
}

/** Encode to WebP in the browser (alpha kept). null if the browser can't. */
async function encodeWebp(file: File): Promise<Blob | null> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
  return blob && blob.type === "image/webp" ? blob : null;
}

async function uploadFile(file: File, folder: string): Promise<string> {
  const webp = await encodeWebp(file);
  if (webp) {
    const { path, token, publicUrl } = await api({ action: "sign", folder, name: file.name });
    const { error } = await createClient()
      .storage.from("products")
      .uploadToSignedUrl(path, token, webp, { contentType: "image/webp" });
    if (error) throw new Error(`STORAGE: ${error.message}`);
    return publicUrl;
  }
  // Browser can't encode WebP (old Safari): let the server convert it.
  if (file.size > SERVER_LIMIT) throw new Error("TOO_BIG_FOR_THIS_BROWSER // USE_CHROME");
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);
  const res = await fetch("/api/admin/product-image", { method: "POST", body: form });
  const data = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok || data.error) throw new Error(data.error ?? `HTTP_${res.status}`);
  return data.publicUrl;
}

/** Image files from a drop: plain images, plus the images inside any .zip. */
async function expand(files: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const f of files) {
    if (f.type.startsWith("image/")) {
      out.push(f);
    } else if (/\.zip$/i.test(f.name) || f.type.includes("zip")) {
      const { default: JSZip } = await import("jszip");
      const zip = await JSZip.loadAsync(f);
      const entries = Object.values(zip.files).filter((e) => {
        const base = e.name.split("/").pop() ?? "";
        return !e.dir && !e.name.startsWith("__MACOSX/") && !base.startsWith(".") && IMAGE_EXT.test(base);
      });
      for (const e of entries) {
        const base = e.name.split("/").pop()!;
        const ext = base.split(".").pop()!.toLowerCase();
        const type = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
        out.push(new File([await e.async("blob")], base, { type }));
      }
    }
  }
  return out.sort((a, b) => byName(a.name, b.name));
}

const looksLikeUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

// With two fields in one panel (IMAGES + REAL_PHOTOS), Ctrl+V goes to the one
// the pointer or focus was in last; before that, to the primary one.
let pasteOwner: string | null = null;

export function ImageManager({
  value,
  onChange,
  folder,
  active = true,
  onBusy,
  label = "images",
  hint = "Sorted by file name. Drag to reorder. First = cover. Saved as WebP.",
  primary = true,
}: {
  value: string[];
  onChange: Dispatch<SetStateAction<string[]>>;
  /** Storage folder, normally the product slug. */
  folder: string;
  /** Listen for Ctrl+V only while the panel is open. */
  active?: boolean;
  /** True while photos are still uploading: keep SAVE off until it's false. */
  onBusy?: (busy: boolean) => void;
  label?: string;
  hint?: string;
  /** Gets Ctrl+V before any field was pointed at. One per panel. */
  primary?: boolean;
}) {
  const ownerId = useId();
  useEffect(
    () => () => {
      if (pasteOwner === ownerId) pasteOwner = null;
    },
    [ownerId],
  );
  const [pending, setPending] = useState<Pending[]>([]);
  const [linkText, setLinkText] = useState("");
  const [textMode, setTextMode] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // One queue for everything, processed in order, so the stored order always
  // matches the drop order even when batches are added while one is running.
  const queue = useRef<Job[]>([]);
  const running = useRef(false);
  const folderRef = useRef(folder);
  folderRef.current = folder;

  const patch = useCallback((id: string, p: Partial<Pending>) => {
    setPending((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));
  }, []);

  const pump = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const job = queue.current.shift()!;
      patch(job.id, { status: "working" });
      try {
        const url = job.file
          ? await uploadFile(job.file, folderRef.current)
          : (await api({ action: "import", folder: folderRef.current, url: job.url })).publicUrl;
        onChange((prev) => (prev.includes(url) ? prev : [...prev, url]));
        setPending((list) => {
          const done = list.find((x) => x.id === job.id);
          if (done?.preview) URL.revokeObjectURL(done.preview);
          return list.filter((x) => x.id !== job.id);
        });
      } catch (err) {
        patch(job.id, { status: "error", error: err instanceof Error ? err.message : String(err) });
      }
    }
    running.current = false;
  }, [onChange, patch]);

  const enqueue = useCallback(
    (jobs: (Job & { label: string; preview?: string })[]) => {
      if (!jobs.length) return;
      setPending((list) => [
        ...list,
        ...jobs.map((j) => ({ id: j.id, label: j.label, preview: j.preview, status: "waiting" as const })),
      ]);
      queue.current.push(...jobs.map(({ id, file, url }) => ({ id, file, url })));
      void pump();
    },
    [pump],
  );

  const addFiles = useCallback(
    async (raw: File[]) => {
      const files = await expand(raw);
      enqueue(
        files.map((file) => ({
          id: crypto.randomUUID(),
          file,
          label: file.name,
          preview: URL.createObjectURL(file),
        })),
      );
    },
    [enqueue],
  );

  const addLinks = useCallback(
    (text: string) => {
      const urls = text.split(/\s+/).filter(looksLikeUrl);
      enqueue(urls.map((url) => ({ id: crypto.randomUUID(), url, label: url, preview: url })));
      return urls.length;
    },
    [enqueue],
  );

  // Ctrl+V anywhere in the panel: pasted pictures upload; a pasted link
  // imports unless you're typing in another field.
  useEffect(() => {
    if (!active) return;
    function onPaste(e: ClipboardEvent) {
      if (pasteOwner ? pasteOwner !== ownerId : !primary) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
        return;
      }
      const t = e.target as HTMLElement | null;
      const typing = t?.closest("input, textarea, [contenteditable=true]");
      const text = e.clipboardData?.getData("text") ?? "";
      if (!typing && looksLikeUrl(text)) {
        e.preventDefault();
        addLinks(text);
      }
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [active, addFiles, addLinks, ownerId, primary]);

  const busy = pending.some((p) => p.status !== "error");
  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  function move(from: number, to: number) {
    if (from === to) return;
    onChange((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }

  const isFileDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  return (
    <div
      onPointerEnter={() => {
        pasteOwner = ownerId;
      }}
      onFocusCapture={() => {
        pasteOwner = ownerId;
      }}
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] uppercase text-[#6b7280]">
          {label} {value.length > 0 && `// ${value.length}`}
          {busy && <span className="ml-2 text-[#b45309]">// uploading…</span>}
        </span>
        <button
          type="button"
          onClick={() => setTextMode((v) => !v)}
          className="text-[10px] uppercase text-[#9ca3af] underline-offset-2 hover:text-black hover:underline"
        >
          {textMode ? "show_thumbnails" : "edit_as_text"}
        </button>
      </div>

      {textMode ? (
        <>
          <textarea
            rows={4}
            value={value.join("\n")}
            onChange={(e) =>
              onChange(e.target.value.split("\n").map((s) => s.trim()).filter(Boolean))
            }
            placeholder="One URL per line"
            className="w-full border border-[#e5e5e5] px-3 py-2 font-mono text-[12px] focus:border-black focus:outline-none focus:ring-0"
          />
          <span className="mt-1 block text-[11px] text-[#9ca3af]">Each line = one image URL. First = cover.</span>
        </>
      ) : (
        <div
          onDragOver={(e) => {
            if (isFileDrag(e)) {
              e.preventDefault();
              setFileOver(true);
            }
          }}
          onDragLeave={() => setFileOver(false)}
          onDrop={(e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            setFileOver(false);
            void addFiles(Array.from(e.dataTransfer.files));
          }}
          className={cn(
            "border border-dashed p-2 transition-colors",
            fileOver ? "border-black bg-[#f5f5f5]" : "border-[#d4d4d4]",
          )}
        >
          <div className="grid grid-cols-4 gap-2">
            {value.map((url, i) => (
              <div
                key={url}
                draggable
                onDragStart={(e) => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (dragFrom !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  if (dragFrom === null) return;
                  e.preventDefault();
                  e.stopPropagation();
                  move(dragFrom, i);
                  setDragFrom(null);
                }}
                onDragEnd={() => setDragFrom(null)}
                className={cn(
                  "group relative aspect-square cursor-grab border bg-[#f5f5f5] active:cursor-grabbing",
                  i === 0 ? "border-black" : "border-[#e5e5e5]",
                  dragFrom === i && "opacity-40",
                )}
                title={url}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt="" draggable={false} className="h-full w-full object-contain p-1" />
                <span className="absolute left-1 top-1 bg-white/90 px-1 font-mono text-[9px] text-[#6b7280]">
                  {i === 0 ? "COVER" : String(i + 1).padStart(2, "0")}
                </span>
                <button
                  type="button"
                  onClick={() => onChange((prev) => prev.filter((u) => u !== url))}
                  className="absolute right-1 top-1 hidden bg-black p-0.5 text-white group-hover:block"
                  aria-label="Remove image"
                >
                  <X size={12} />
                </button>
                {i > 0 && (
                  <button
                    type="button"
                    onClick={() => move(i, 0)}
                    className="absolute inset-x-1 bottom-1 hidden bg-white/90 py-0.5 font-mono text-[9px] uppercase text-black group-hover:block"
                  >
                    [ cover ]
                  </button>
                )}
              </div>
            ))}

            {pending.map((p) => (
              <div
                key={p.id}
                className={cn(
                  "relative aspect-square border bg-[#fafafa]",
                  p.status === "error" ? "border-[#f87171]" : "border-[#e5e5e5]",
                )}
                title={p.error ?? p.label}
              >
                {p.preview && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.preview} alt="" className="h-full w-full object-contain p-1 opacity-40" />
                )}
                <span
                  className={cn(
                    "absolute inset-x-1 bottom-1 truncate font-mono text-[9px] uppercase",
                    p.status === "error" ? "text-[#dc2626]" : "text-[#b45309]",
                  )}
                >
                  {p.status === "error" ? p.error : p.status === "working" ? "storing…" : "waiting"}
                </span>
                {p.status === "error" && (
                  <button
                    type="button"
                    onClick={() => setPending((list) => list.filter((x) => x.id !== p.id))}
                    className="absolute right-1 top-1 bg-black p-0.5 text-white"
                    aria-label="Dismiss"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            ))}

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex aspect-square flex-col items-center justify-center border border-[#e5e5e5] text-center font-mono text-[9px] uppercase leading-tight text-[#9ca3af] hover:border-black hover:text-black"
            >
              <span className="text-[18px] leading-none">+</span>
              <span className="mt-1">drop / zip
                <br />
                ctrl+v</span>
            </button>
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/avif,.zip,application/zip"
            className="hidden"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />

          <div className="mt-2 flex gap-2">
            <input
              value={linkText}
              onChange={(e) => setLinkText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (addLinks(linkText)) setLinkText("");
                }
              }}
              placeholder="Paste an image link…"
              className="min-w-0 flex-1 border border-[#e5e5e5] px-2 py-1.5 text-[12px] focus:border-black focus:outline-none focus:ring-0"
            />
            <button
              type="button"
              disabled={!looksLikeUrl(linkText.split(/\s+/)[0] ?? "")}
              onClick={() => {
                if (addLinks(linkText)) setLinkText("");
              }}
              className="border border-black px-3 text-[10px] uppercase tracking-[0.1em] disabled:border-[#e5e5e5] disabled:text-[#d4d4d4]"
            >
              import
            </button>
          </div>
        </div>
      )}
      <span className="mt-1 block text-[11px] text-[#9ca3af]">{hint}</span>
    </div>
  );
}
