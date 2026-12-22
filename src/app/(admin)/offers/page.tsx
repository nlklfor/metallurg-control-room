"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { formatDateTime } from "@/lib/utils/format";
import type { Offer, OfferStatus } from "@/types";

// MAKE_OFFER. Customers offer a price on items with OFFERS_OPEN (product
// editor). ACCEPT holds one unit for 48 h and emails a checkout link at the
// offered price (respond-offer edge function → accept_offer() in the
// database); the bot also messages them if they linked Telegram. An unused
// hold ends by itself and the unit goes back to stock. Customers pick from the
// item's range (max discount in the product editor), so no offer is below it.

type Filter = "open" | "all";

const STATUS_LABEL: Record<OfferStatus, string> = {
  pending: "waiting",
  accepted: "accepted / held",
  declined: "declined",
  auto_declined: "below minimum",
  expired: "hold ended",
  ordered: "ordered",
};

const uah = (n: number) => `${n.toLocaleString("uk-UA")} UAH`;

function hoursLeft(iso: string | null): string {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "ending";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return `${h}h ${String(m).padStart(2, "0")}m left`;
}

const ERRORS: Record<string, string> = {
  OFFER_NOT_PENDING: "This offer was already answered. Reload the list.",
  OFFER_NO_STOCK:
    "No stock left in that size, so it can't be held. Decline it instead.",
  Forbidden: "Your session ended. Log in again.",
};

export default function OffersPage() {
  const [rows, setRows] = useState<Offer[]>([]);
  const [filter, setFilter] = useState<Filter>("open");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("offers")
      .select("*, products(name, slug, price, image_url), orders(order_number)")
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) setError(error.message);
    else {
      setError(null);
      setRows((data as Offer[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function respond(o: Offer, action: "accept" | "decline") {
    const what =
      action === "accept"
        ? `Accept ${uah(o.amount)} from ${o.customer_name}?\n\nOne unit${o.size ? ` (size ${o.size})` : ""} is held for 48 h and ${o.email} gets a checkout link at this price.`
        : `Decline ${uah(o.amount)} from ${o.customer_name}? They get an email.`;
    if (!window.confirm(what)) return;
    setBusyId(o.id);
    setError(null);
    setNotice(null);
    const supabase = createClient();
    const { data, error: fnErr } = await supabase.functions.invoke(
      "respond-offer",
      {
        body: { offer_id: o.id, action },
      },
    );
    setBusyId(null);
    if (fnErr) {
      const ctx = (fnErr as { context?: Response }).context;
      const detail = ctx ? await ctx.json().catch(() => null) : null;
      const code = detail?.error ?? fnErr.message;
      setError(ERRORS[code] ?? code);
      await loadData();
      return;
    }
    if (data && data.emailed === false) {
      setNotice(
        "Saved, but the email could not be sent. Write to the customer yourself.",
      );
    }
    await loadData();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          Loading offers...
        </p>
      </div>
    );
  }

  const shown =
    filter === "open"
      ? rows.filter((r) => r.status === "pending" || r.status === "accepted")
      : rows;
  const pending = rows.filter((r) => r.status === "pending").length;
  const held = rows.filter((r) => r.status === "accepted").length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          // OFFERS: {pending} WAITING / {held} HELD
        </p>
        <div className="flex">
          {(["open", "all"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={cn(
                "border px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] transition-colors",
                filter === f
                  ? "border-black bg-black text-white"
                  : "border-[#e5e5e5] text-[#6b7280] hover:border-black",
              )}
            >
              {f === "open" ? "Waiting + held" : "All"}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-600">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 border border-[#e5e5e5] bg-[#fafafa] px-4 py-2 text-sm text-[#0a0a0a]">
          {notice}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="border border-[#e5e5e5] py-16 text-center">
          <p className="text-[13px] text-[#6b7280]">
            {filter === "open" ? "Nothing waiting." : "No offers yet."} Switch
            OFFERS_OPEN on for a product in PRODUCTS.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-[#e5e5e5] bg-white">
          <table className="w-full min-w-[860px] text-left text-[12px]">
            <thead className="border-b border-[#e5e5e5] text-[10px] uppercase tracking-[0.15em] text-[#6b7280]">
              <tr>
                <th className="px-4 py-3 font-normal">Object</th>
                <th className="px-4 py-3 font-normal">Offer</th>
                <th className="px-4 py-3 font-normal">Customer</th>
                <th className="px-4 py-3 font-normal">Status</th>
                <th className="px-4 py-3 font-normal" />
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => {
                const pct = Math.round((o.amount / o.list_price) * 100);
                const done = o.status !== "pending" && o.status !== "accepted";
                return (
                  <tr
                    key={o.id}
                    className={cn(
                      "border-b border-[#f5f5f5]",
                      done && "opacity-50",
                    )}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {o.products?.image_url?.[0] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={o.products.image_url[0]}
                            alt=""
                            className="h-10 w-10 flex-shrink-0 bg-[#f5f5f5] object-cover"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[#0a0a0a]">
                            {o.products?.name ?? "deleted product"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                            {[
                              o.size && `size ${o.size}`,
                              formatDateTime(o.created_at),
                            ]
                              .filter(Boolean)
                              .join(" / ")}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <p className="font-semibold text-[#0a0a0a]">
                        {uah(o.amount)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#9ca3af]">
                        {pct}% of {uah(o.list_price)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-[#0a0a0a]">{o.customer_name}</p>
                      <p className="mt-0.5 text-[11px] text-[#6b7280]">
                        {[
                          o.email,
                          o.contact,
                          o.customer_chat_id ? "telegram linked" : null,
                        ]
                          .filter(Boolean)
                          .join(" / ")}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 text-[10px] uppercase tracking-[0.15em]",
                          o.status === "pending"
                            ? "bg-black text-white"
                            : o.status === "accepted" || o.status === "ordered"
                              ? "border border-black text-black"
                              : "border border-[#e5e5e5] text-[#9ca3af]",
                        )}
                      >
                        {STATUS_LABEL[o.status]}
                      </span>
                      {o.status === "accepted" && (
                        <p className="mt-1 text-[11px] text-[#6b7280]">
                          {hoursLeft(o.expires_at)}
                        </p>
                      )}
                      {o.status === "ordered" && o.orders?.order_number && (
                        <p className="mt-1 text-[11px] text-[#6b7280]">
                          {o.orders.order_number}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {o.status === "pending" && (
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void respond(o, "accept")}
                            disabled={busyId !== null}
                            className="bg-black px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.15em] text-white transition-opacity disabled:opacity-30"
                          >
                            {busyId === o.id ? "…" : "Accept"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void respond(o, "decline")}
                            disabled={busyId !== null}
                            className="border border-black px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] transition-colors hover:bg-black hover:text-white disabled:opacity-30"
                          >
                            Decline
                          </button>
                        </div>
                      )}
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
