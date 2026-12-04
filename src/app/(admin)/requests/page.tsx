"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { formatDateTime } from "@/lib/utils/format";
import type { ObjectRequest, ObjectRequestStatus } from "@/types";

// REQUEST_OBJECT inbox: requests sent from the site's /request page (the
// request-object edge function also pings the owner in Telegram). Reply to the
// contact by hand, then move the status along and keep a note here.

const STATUSES: ObjectRequestStatus[] = ["new", "searching", "found", "closed"];

const STATUS_STYLE: Record<ObjectRequestStatus, string> = {
  new: "bg-black text-white",
  searching: "border border-black text-black",
  found: "bg-[#15803D] text-white",
  closed: "text-[#9ca3af] border border-[#e5e5e5]",
};

// Public site (for "similar to" product links). Update when the domain goes live.
const SITE_URL = "https://metallurg.vercel.app";

const PHOTO_BUCKET = "request-images";

type Row = ObjectRequest & {
  product?: { name: string | null; slug: string | null } | null;
  /** signed URLs for image_paths (private bucket), filled after loading */
  photoUrls?: string[];
};

/** Telegram handle → t.me link; anything else is shown as text. */
function contactHref(contact: string): string | null {
  const c = contact.trim();
  const m = c.match(/^(?:@|https?:\/\/t\.me\/)([A-Za-z0-9_]{4,32})$/);
  if (m) return `https://t.me/${m[1]}`;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return `mailto:${c}`;
  if (/^\+?[\d\s()-]{9,}$/.test(c)) return `tel:${c.replace(/[^\d+]/g, "")}`;
  return null;
}

function RequestCard({
  row,
  onChange,
  onDelete,
}: {
  row: Row;
  onChange: (id: string, patch: Partial<ObjectRequest>) => Promise<boolean>;
  onDelete: (id: string) => void;
}) {
  const [note, setNote] = useState(row.admin_note ?? "");
  const [saving, setSaving] = useState(false);
  const href = contactHref(row.contact);
  const noteDirty = note !== (row.admin_note ?? "");

  async function save(patch: Partial<ObjectRequest>) {
    setSaving(true);
    await onChange(row.id, patch);
    setSaving(false);
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-3 border border-[#e5e5e5] bg-white p-4",
        row.status === "closed" && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-[#0a0a0a]">
            {row.model}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6b7280]">
            {[
              row.size && `SIZE ${row.size}`,
              row.budget != null &&
                `BUDGET ${row.budget.toLocaleString("uk-UA")} UAH`,
              formatDateTime(row.created_at),
            ]
              .filter(Boolean)
              .join(" / ")}
          </p>
        </div>
        <span
          className={cn(
            "px-2 py-0.5 text-[10px] uppercase tracking-[0.15em]",
            STATUS_STYLE[row.status],
          )}
        >
          {row.status}
        </span>
      </div>

      <div className="text-[13px]">
        <span className="text-[10px] uppercase tracking-[0.15em] text-[#6b7280]">
          contact{" "}
        </span>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            {row.contact}
          </a>
        ) : (
          <span className="select-all">{row.contact}</span>
        )}
      </div>

      {row.product?.slug && (
        <div className="text-[12px]">
          <span className="text-[10px] uppercase tracking-[0.15em] text-[#6b7280]">
            similar to{" "}
          </span>
          <a
            href={`${SITE_URL}/product/${row.product.slug}`}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            {row.product.name ?? row.product.slug}
          </a>
        </div>
      )}

      {row.photoUrls && row.photoUrls.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {row.photoUrls.map((url, i) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noreferrer"
              className="block h-24 w-24 border border-[#e5e5e5] transition-colors hover:border-black"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- signed URL, no optimizer */}
              <img
                src={url}
                alt={`Photo ${i + 1}`}
                className="h-full w-full object-cover"
              />
            </a>
          ))}
        </div>
      )}

      {row.notes && (
        <p className="whitespace-pre-wrap border-l-2 border-[#e5e5e5] pl-3 text-[12px] text-[#374151]">
          {row.notes}
        </p>
      )}

      <div className="flex flex-col gap-2 border-t border-[#f5f5f5] pt-3 sm:flex-row sm:items-start">
        <select
          value={row.status}
          disabled={saving}
          onChange={(e) =>
            void save({ status: e.target.value as ObjectRequestStatus })
          }
          className="border border-[#e5e5e5] bg-white px-3 py-2 text-[12px] uppercase focus:border-black focus:outline-none"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Admin note (price found, where, follow-up…)"
          maxLength={1000}
          rows={1}
          className="min-h-[38px] flex-1 resize-y border border-[#e5e5e5] px-3 py-2 text-[12px] focus:border-black focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!noteDirty || saving}
            onClick={() => void save({ admin_note: note.trim() || null })}
            className="border border-black px-3 py-2 text-[11px] uppercase tracking-[0.15em] transition-colors hover:bg-black hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
          >
            Save note
          </button>
          <button
            type="button"
            aria-label="Delete request"
            onClick={() => onDelete(row.id)}
            className="border border-[#e5e5e5] px-2.5 text-[#6b7280] transition-colors hover:border-red-500 hover:text-red-500"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RequestsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<ObjectRequestStatus | "open" | "all">(
    "open",
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("object_requests")
      .select("*, product:products(name, slug)")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }
    setError(null);
    const list = ((data as Row[]) ?? []).map((r) => ({
      ...r,
      image_paths: r.image_paths ?? [],
    }));

    // Photos live in a private bucket: one batch of 1-hour signed URLs.
    const paths = list.flatMap((r) => r.image_paths);
    if (paths.length) {
      const { data: signed } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrls(paths, 60 * 60);
      const byPath = new Map(
        (signed ?? [])
          .filter((x) => x.signedUrl)
          .map((x) => [x.path, x.signedUrl]),
      );
      for (const r of list) {
        r.photoUrls = r.image_paths
          .map((p) => byPath.get(p))
          .filter((u): u is string => !!u);
      }
    }
    setRows(list);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const update = useCallback(
    async (id: string, patch: Partial<ObjectRequest>) => {
      const supabase = createClient();
      const values = { ...patch, updated_at: new Date().toISOString() };
      const { error } = await supabase
        .from("object_requests")
        .update(values)
        .eq("id", id);
      if (error) {
        setError(error.message);
        return false;
      }
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...values } : r)));
      return true;
    },
    [],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!window.confirm("Delete this request?")) return;
      const supabase = createClient();
      const paths = rows.find((r) => r.id === id)?.image_paths ?? [];
      const { error } = await supabase
        .from("object_requests")
        .delete()
        .eq("id", id);
      if (error) {
        setError(error.message);
        return;
      }
      if (paths.length) await supabase.storage.from(PHOTO_BUCKET).remove(paths);
      setRows((rs) => rs.filter((r) => r.id !== id));
    },
    [rows],
  );

  const counts = Object.fromEntries(
    STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]),
  ) as Record<ObjectRequestStatus, number>;
  const visible = rows.filter((r) =>
    filter === "all"
      ? true
      : filter === "open"
        ? r.status !== "closed"
        : r.status === filter,
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          Loading requests...
        </p>
      </div>
    );
  }

  const tabs: { key: typeof filter; label: string }[] = [
    { key: "open", label: `OPEN ${rows.length - counts.closed}` },
    ...STATUSES.map((s) => ({
      key: s,
      label: `${s.toUpperCase()} ${counts[s]}`,
    })),
    { key: "all", label: `ALL ${rows.length}` },
  ];

  return (
    <div>
      <div className="mb-4">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          // REQUEST_OBJECT: {counts.new} NEW
        </p>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setFilter(t.key)}
            className={cn(
              "border px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] transition-colors",
              filter === t.key
                ? "border-black bg-black text-white"
                : "border-[#e5e5e5] text-[#6b7280] hover:border-black hover:text-black",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-4 rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {visible.map((row) => (
          <RequestCard
            key={`${row.id}-${row.updated_at}`}
            row={row}
            onChange={update}
            onDelete={(id) => void remove(id)}
          />
        ))}
      </div>

      {visible.length === 0 && (
        <div className="border border-[#e5e5e5] py-20 text-center">
          <p className="text-[13px] text-[#6b7280]">No requests here.</p>
        </div>
      )}
    </div>
  );
}
