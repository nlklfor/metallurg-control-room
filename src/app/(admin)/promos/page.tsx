"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { formatDateTime } from "@/lib/utils/format";
import type { PromoCode, PromoKind } from "@/types";

// Promo codes. The site checks a code through the check-promo edge function;
// the order itself (create_order in the database) re-checks it, counts the use
// and computes the discount, which only ever applies to items, never delivery.
// A used code can't be deleted (orders keep its name) — pause it instead.

const CODE_RE = /^[A-Z0-9_-]{3,32}$/;

const inputClass =
  "w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0";

function describe(p: Pick<PromoCode, "kind" | "value">) {
  return p.kind === "percent"
    ? `−${p.value}%`
    : `−${p.value.toLocaleString("uk-UA")} UAH`;
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1 block text-[10px] uppercase tracking-[0.15em] text-[#6b7280]">
      {children}
    </span>
  );
}

function CreateForm({ onCreated }: { onCreated: () => void }) {
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<PromoKind>("percent");
  const [value, setValue] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [minOrder, setMinOrder] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const num = Number(value);
  const valueOk =
    Number.isInteger(num) &&
    (kind === "percent" ? num >= 1 && num <= 90 : num >= 1 && num <= 1_000_000);
  const maxOk = maxUses === "" || (Number.isInteger(Number(maxUses)) && Number(maxUses) > 0);
  const minOk = minOrder === "" || (Number.isInteger(Number(minOrder)) && Number(minOrder) > 0);
  const valid = CODE_RE.test(code) && valueOk && maxOk && minOk;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { error } = await supabase.from("promo_codes").insert({
      code,
      kind,
      value: num,
      max_uses: maxUses === "" ? null : Number(maxUses),
      min_order: minOrder === "" ? null : Number(minOrder),
      note: note.trim() || null,
    });
    setSaving(false);
    if (error) {
      setError(error.code === "23505" ? `Code ${code} already exists.` : error.message);
      return;
    }
    setCode("");
    setValue("");
    setMaxUses("");
    setMinOrder("");
    setNote("");
    onCreated();
  }

  return (
    <form onSubmit={submit} className="mb-6 border border-[#e5e5e5] bg-white p-4">
      <p className="mb-4 text-[11px] uppercase tracking-[0.2em] text-[#0a0a0a]">// NEW_CODE</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="lg:col-span-2">
          <FieldLabel>Code</FieldLabel>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))}
            placeholder="MTL_BASE_USER"
            maxLength={32}
            className={cn(inputClass, "uppercase tracking-[0.08em]")}
          />
        </label>
        <div>
          <FieldLabel>Type</FieldLabel>
          <div className="flex h-[38px]">
            {(["percent", "fixed"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={cn(
                  "flex-1 border text-[11px] uppercase tracking-[0.1em] transition-colors",
                  kind === k
                    ? "border-black bg-black text-white"
                    : "border-[#e5e5e5] text-[#6b7280] hover:border-black"
                )}
              >
                {k === "percent" ? "%" : "UAH"}
              </button>
            ))}
          </div>
        </div>
        <label>
          <FieldLabel>{kind === "percent" ? "Percent (1–90)" : "Amount, UAH"}</FieldLabel>
          <input
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
            placeholder={kind === "percent" ? "10" : "500"}
            className={inputClass}
          />
        </label>
        <label>
          <FieldLabel>Max uses</FieldLabel>
          <input
            inputMode="numeric"
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ""))}
            placeholder="unlimited"
            className={inputClass}
          />
        </label>
        <label>
          <FieldLabel>Min order, UAH</FieldLabel>
          <input
            inputMode="numeric"
            value={minOrder}
            onChange={(e) => setMinOrder(e.target.value.replace(/\D/g, ""))}
            placeholder="none"
            className={inputClass}
          />
        </label>
        <label className="sm:col-span-2 lg:col-span-5">
          <FieldLabel>Note (only you see it)</FieldLabel>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Instagram story, December"
            maxLength={200}
            className={inputClass}
          />
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={!valid || saving}
            className="h-[38px] w-full bg-black text-[11px] font-bold uppercase tracking-[0.15em] text-white transition-opacity disabled:cursor-not-allowed disabled:opacity-30"
          >
            {saving ? "Saving…" : "Create"}
          </button>
        </div>
      </div>
      <p className="mt-3 text-[11px] text-[#6b7280]">
        Applies to items only, never delivery. Letters, digits, _ and -, 3–32 characters.
      </p>
      {error && <p className="mt-2 text-[12px] text-red-600">{error}</p>}
    </form>
  );
}

export default function PromosPage() {
  const [rows, setRows] = useState<PromoCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("promo_codes")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) setError(error.message);
    else {
      setError(null);
      setRows((data as PromoCode[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function toggle(p: PromoCode) {
    const supabase = createClient();
    const { error } = await supabase
      .from("promo_codes")
      .update({ active: !p.active })
      .eq("code", p.code);
    if (error) setError(error.message);
    else setRows((rs) => rs.map((r) => (r.code === p.code ? { ...r, active: !p.active } : r)));
  }

  async function remove(p: PromoCode) {
    if (p.uses > 0) return;
    if (!window.confirm(`Delete ${p.code}?`)) return;
    const supabase = createClient();
    const { error } = await supabase.from("promo_codes").delete().eq("code", p.code);
    if (error) setError(error.message);
    else setRows((rs) => rs.filter((r) => r.code !== p.code));
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">Loading codes...</p>
      </div>
    );
  }

  const activeCount = rows.filter((r) => r.active).length;

  return (
    <div>
      <p className="mb-4 text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
        // PROMO_CODES: {activeCount} ACTIVE / {rows.length} TOTAL
      </p>

      <CreateForm onCreated={() => void loadData()} />

      {error && (
        <div className="mb-4 rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-600">
          {error}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="border border-[#e5e5e5] py-16 text-center">
          <p className="text-[13px] text-[#6b7280]">No codes yet.</p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-[#e5e5e5] bg-white">
          <table className="w-full min-w-[720px] text-left text-[12px]">
            <thead className="border-b border-[#e5e5e5] text-[10px] uppercase tracking-[0.15em] text-[#6b7280]">
              <tr>
                <th className="px-4 py-3 font-normal">Code</th>
                <th className="px-4 py-3 font-normal">Discount</th>
                <th className="px-4 py-3 font-normal">Used</th>
                <th className="px-4 py-3 font-normal">Min order</th>
                <th className="px-4 py-3 font-normal">Status</th>
                <th className="px-4 py-3 font-normal" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const usedUp = p.max_uses !== null && p.uses >= p.max_uses;
                return (
                  <tr
                    key={p.code}
                    className={cn("border-b border-[#f5f5f5]", !p.active && "opacity-50")}
                  >
                    <td className="px-4 py-3">
                      <p className="font-semibold tracking-[0.06em] text-[#0a0a0a]">{p.code}</p>
                      <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                        {[p.note, formatDateTime(p.created_at)].filter(Boolean).join(" / ")}
                      </p>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{describe(p)}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {p.uses}
                      {p.max_uses !== null && ` / ${p.max_uses}`}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {p.min_order ? `${p.min_order.toLocaleString("uk-UA")} UAH` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 text-[10px] uppercase tracking-[0.15em]",
                          !p.active
                            ? "border border-[#e5e5e5] text-[#9ca3af]"
                            : usedUp
                              ? "border border-black text-black"
                              : "bg-black text-white"
                        )}
                      >
                        {!p.active ? "paused" : usedUp ? "used up" : "active"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void toggle(p)}
                          className="border border-black px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] transition-colors hover:bg-black hover:text-white"
                        >
                          {p.active ? "Pause" : "Activate"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(p)}
                          disabled={p.uses > 0}
                          title={p.uses > 0 ? "Used in orders: pause it instead" : "Delete"}
                          aria-label={`Delete ${p.code}`}
                          className="border border-[#e5e5e5] px-2 text-[#6b7280] transition-colors hover:border-red-500 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:border-[#e5e5e5] disabled:hover:text-[#6b7280]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
