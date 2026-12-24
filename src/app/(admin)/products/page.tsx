"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils/cn";
import { StatusBadge } from "@/components/StatusBadge";
import type { Product, ProductCategory, WearNote } from "@/types";
import { parseWeightKg } from "@/lib/utils/weight";
import { generateSku } from "@/lib/utils/sku";
import { ImageManager } from "@/components/ImageManager";
import { WearNotesEditor } from "@/components/WearNotesEditor";

type StockStatus = NonNullable<Product["stock_status"]>;
type SizeEntry = { size: string; qty: number };

/** Convert a product name to a URL-safe slug */
function toSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")   // remove non-word chars (except spaces and hyphens)
    .replace(/[\s_]+/g, "-")    // spaces/underscores → hyphens
    .replace(/-+/g, "-")        // collapse multiple hyphens
    .replace(/^-+|-+$/g, "");   // trim leading/trailing hyphens
}

function sizeStockToEntries(obj: Record<string, number> | null): SizeEntry[] {
  if (!obj) return [];
  return Object.entries(obj).map(([size, qty]) => ({ size, qty }));
}

function entriesToSizeStock(entries: SizeEntry[]): Record<string, number> {
  return Object.fromEntries(
    entries.filter((e) => e.size.trim()).map((e) => [e.size.trim(), e.qty]),
  );
}

function deriveSizes(entries: SizeEntry[]): (string | number)[] {
  return entries
    .filter((e) => e.size.trim())
    .map((e) => {
      const n = Number(e.size.trim());
      return Number.isNaN(n) ? e.size.trim() : n;
    });
}

function deriveQuantity(entries: SizeEntry[]): number {
  return entries.reduce((sum, e) => sum + e.qty, 0);
}

function sameStock(
  a: Record<string, number> | null | undefined,
  b: Record<string, number> | null | undefined,
): boolean {
  const norm = (o: Record<string, number> | null | undefined) =>
    JSON.stringify(Object.entries(o ?? {}).sort(([x], [y]) => x.localeCompare(y)));
  return norm(a) === norm(b);
}

function rowToProduct(row: Record<string, unknown>): Product {
  return {
    id: String(row.id),
    created_at: String(row.created_at),
    name: row.name == null ? null : String(row.name),
    price: row.price == null ? null : Number(row.price),
    description: row.description == null ? null : String(row.description),
    image_url: Array.isArray(row.image_url)
      ? (row.image_url as string[])
      : null,
    model_3d_url:
      row.model_3d_url == null ? null : String(row.model_3d_url),
    sizes: Array.isArray(row.sizes)
      ? (row.sizes as (string | number)[])
      : null,
    size_stock:
      row.size_stock != null &&
      typeof row.size_stock === "object" &&
      !Array.isArray(row.size_stock)
        ? (row.size_stock as Record<string, number>)
        : null,
    is_new: row.is_new == null ? null : Boolean(row.is_new),
    stock_status: (row.stock_status as StockStatus) ?? null,
    category: (row.category as ProductCategory) ?? null,
    slug: row.slug == null ? null : String(row.slug),
    quantity: row.quantity == null ? null : Number(row.quantity),
    materials: row.materials == null ? null : String(row.materials),
    weight: row.weight == null ? null : String(row.weight),
    sku: row.sku == null ? null : String(row.sku),
    box: row.box == null ? null : String(row.box),
    condition: row.condition == null ? null : String(row.condition),
    condition_grade: row.condition_grade == null ? null : Number(row.condition_grade),
    real_images: Array.isArray(row.real_images) ? (row.real_images as string[]) : [],
    wear_notes: Array.isArray(row.wear_notes)
      ? (row.wear_notes as unknown[])
          .filter((n): n is { text: string; photo?: string | null } =>
            !!n && typeof n === "object" && typeof (n as { text?: unknown }).text === "string",
          )
          .map((n) => ({ text: n.text, photo: n.photo ?? null }))
      : [],
    drop_at: row.drop_at == null ? null : String(row.drop_at),
    offers_open: Boolean(row.offers_open),
    offer_max_discount: row.offer_max_discount == null ? 500 : Number(row.offer_max_discount),
  };
}

/** ISO → value for <input type="datetime-local"> in the browser's time zone. */
function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "2026-12-05T20:00" (browser time) → ISO in UTC, or null when empty. */
function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isClassified(iso: string | null | undefined): boolean {
  return !!iso && new Date(iso).getTime() > Date.now();
}

function kyivStamp(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Kyiv",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

// Fixed scale (DB check): DS = deadstock, VNDS = worn once or twice, USED.
const CONDITION_OPTIONS = [
  { value: "DS", label: "DS — deadstock, new unworn" },
  { value: "VNDS", label: "VNDS — worn once or twice" },
  { value: "USED", label: "USED — worn" },
] as const;

const STOCK_OPTIONS: StockStatus[] = ["in_stock", "out_of_stock", "pre_order"];
const CATEGORY_OPTIONS: ProductCategory[] = ["apparel", "footwear", "accessories"];

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [panelMode, setPanelMode] = useState<"edit" | "create">("edit");
  const [panelOpen, setPanelOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [toast, setToast] = useState(false);

  const [formName, setFormName] = useState("");
  const [formSlug, setFormSlug] = useState("");
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [formPrice, setFormPrice] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formMaterials, setFormMaterials] = useState("");
  const [formWeight, setFormWeight] = useState("");
  const [formStock, setFormStock] = useState<StockStatus>("in_stock");
  const [formIsNew, setFormIsNew] = useState(false);
  const [formSizeStock, setFormSizeStock] = useState<SizeEntry[]>([]);
  // Only used for products without sizes (size_stock empty); with sizes the
  // quantity is always the sum of size_stock (DB trigger enforces it too).
  const [formQuantity, setFormQuantity] = useState("0");
  const [formCategory, setFormCategory] = useState<ProductCategory | "">("");
  const [formImages, setFormImages] = useState<string[]>([]);
  const [imagesBusy, setImagesBusy] = useState(false);
  const [formRealImages, setFormRealImages] = useState<string[]>([]);
  const [realBusy, setRealBusy] = useState(false);
  const [formWearNotes, setFormWearNotes] = useState<WearNote[]>([]);
  const [formSku, setFormSku] = useState("");
  const [formBox, setFormBox] = useState("");
  const [formCondition, setFormCondition] = useState("");
  const [formGrade, setFormGrade] = useState("");
  const [formDropAt, setFormDropAt] = useState("");
  // MAKE_OFFER: switch + range. Customers pick an offer between
  // price − max discount and price − 50, in 50 UAH steps (shown on the site).
  const [formOffersOpen, setFormOffersOpen] = useState(false);
  const [formOfferMax, setFormOfferMax] = useState("500");
  // Set when the create panel was opened via DUPLICATE (shows a hint).
  const [duplicatedFrom, setDuplicatedFrom] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("products")
      .select("*")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) {
      setLoadError(error.message);
      return;
    }
    setLoadError(null);
    setProducts((data ?? []).map((r) => rowToProduct(r as Record<string, unknown>)));
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  function handleNameChange(value: string) {
    setFormName(value);
    if (!slugManuallyEdited) {
      setFormSlug(toSlug(value));
    }
  }

  function handleSlugChange(value: string) {
    setFormSlug(value);
    setSlugManuallyEdited(true);
  }

  function updateSizeEntry(i: number, patch: Partial<SizeEntry>) {
    setFormSizeStock((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function removeSizeEntry(i: number) {
    setFormSizeStock((prev) => prev.filter((_, j) => j !== i));
  }

  function addSizeEntry() {
    setFormSizeStock((prev) => [...prev, { size: "", qty: 0 }]);
  }

  function openCreate() {
    setActionError(null);
    setDuplicatedFrom(null);
    setSelectedProduct(null);
    setPanelMode("create");
    setFormName("");
    setFormSlug("");
    setSlugManuallyEdited(false);
    setFormPrice("");
    setFormDescription("");
    setFormMaterials("");
    setFormWeight("");
    setFormStock("in_stock");
    setFormIsNew(false);
    setFormSizeStock([]);
    setFormQuantity("0");
    setFormCategory("");
    setFormImages([]);
    setFormRealImages([]);
    setFormWearNotes([]);
    setFormSku("");
    setFormBox("");
    setFormCondition("");
    setFormGrade("");
    setFormDropAt("");
    setFormOffersOpen(false);
    setFormOfferMax("500");
    setPanelOpen(true);
  }

  /**
   * Same object in another colourway: copy every field except photos, SKU and
   * slug. Opens as a NEW product; nothing is saved until SAVE.
   */
  function openDuplicate(p: Product) {
    openEdit(p);
    setSelectedProduct(null);
    setPanelMode("create");
    setDuplicatedFrom(p.name ?? "product");
    setFormSlug(toSlug(p.name ?? ""));
    setSlugManuallyEdited(false);
    setFormImages([]);
    setFormRealImages([]);
    setFormWearNotes([]);
    setFormSku(generateSku(p.name ?? "", products.map((x) => x.sku)));
    setFormDropAt("");
  }

  function openEdit(p: Product) {
    setActionError(null);
    setDuplicatedFrom(null);
    setSelectedProduct(p);
    setPanelMode("edit");
    setFormName(p.name ?? "");
    setFormSlug(p.slug ?? toSlug(p.name ?? ""));
    setSlugManuallyEdited(true);
    setFormPrice(p.price != null ? String(p.price) : "");
    setFormDescription(p.description ?? "");
    setFormMaterials(p.materials ?? "");
    setFormWeight(p.weight ?? "");
    setFormStock(p.stock_status ?? "in_stock");
    setFormIsNew(Boolean(p.is_new));
    setFormSizeStock(sizeStockToEntries(p.size_stock));
    setFormQuantity(String(p.quantity ?? 0));
    setFormCategory(p.category ?? "");
    setFormImages(p.image_url ?? []);
    setFormRealImages(p.real_images ?? []);
    setFormWearNotes(p.wear_notes ?? []);
    setFormSku(p.sku ?? "");
    setFormBox(p.box ?? "");
    setFormCondition(p.condition ?? "");
    setFormGrade(p.condition_grade == null ? "" : String(p.condition_grade));
    setFormDropAt(isoToLocalInput(p.drop_at));
    setFormOffersOpen(Boolean(p.offers_open));
    setFormOfferMax(String(p.offer_max_discount ?? 500));
    setPanelOpen(true);
  }

  async function saveProduct() {
    setActionError(null);
    const weight = parseWeightKg(formWeight);
    if (weight.error) {
      setActionError(weight.error);
      return;
    }
    setSaving(true);
    const supabase = createClient();

    const finalSlug = formSlug.trim() || toSlug(formName);
    const sizeStock = entriesToSizeStock(formSizeStock);
    const hasSizes = Object.keys(sizeStock).length > 0;
    const finalSku =
      formSku.trim() ||
      (panelMode === "create" ? generateSku(formName, products.map((x) => x.sku)) : "");

    // The storefront routes by slug (/product/<slug>) — it must be unique.
    const slugOwner = products.find(
      (x) => x.slug === finalSlug && x.id !== selectedProduct?.id,
    );
    if (finalSlug && slugOwner) {
      setSaving(false);
      setActionError(
        `Slug "${finalSlug}" is already used by "${slugOwner.name}". Change the name (e.g. add the colour) or the slug.`,
      );
      return;
    }
    const skuOwner = products.find(
      (x) =>
        finalSku &&
        x.sku?.toUpperCase() === finalSku.toUpperCase() &&
        x.id !== selectedProduct?.id,
    );
    if (skuOwner) {
      setSaving(false);
      setActionError(`SKU ${finalSku} is already used by "${skuOwner.name}".`);
      return;
    }

    // Stock can change while this panel is open (a customer orders, an order
    // is cancelled). Don't silently overwrite it with the stale snapshot.
    if (panelMode === "edit" && selectedProduct) {
      const { data: fresh, error: freshErr } = await supabase
        .from("products")
        .select("size_stock, quantity")
        .eq("id", selectedProduct.id)
        .single();
      if (freshErr) {
        setSaving(false);
        setActionError(freshErr.message);
        return;
      }
      const stockMoved =
        !sameStock(fresh?.size_stock, selectedProduct.size_stock) ||
        (!hasSizes && Number(fresh?.quantity ?? 0) !== Number(selectedProduct.quantity ?? 0));
      if (stockMoved) {
        setSaving(false);
        setActionError(
          "Stock changed since you opened this product (an order or a cancellation). Close and reopen it to edit the current numbers.",
        );
        await loadProducts();
        return;
      }
    }

    const offerMax = Number(formOfferMax || 500);
    if (offerMax < 50 || offerMax % 50 !== 0) {
      setSaving(false);
      setActionError("Offer range: max discount must be a multiple of 50 UAH (50 or more).");
      return;
    }
    if (formOffersOpen && formPrice !== "" && offerMax >= Number(formPrice)) {
      setSaving(false);
      setActionError("Offer range: max discount must be below the price.");
      return;
    }

    const payload = {
      name: formName || null,
      slug: finalSlug || null,
      price: formPrice === "" ? null : Number(formPrice),
      description: formDescription || null,
      materials: formMaterials || null,
      weight: weight.value,
      stock_status: formStock,
      is_new: formIsNew,
      category: formCategory || null,
      size_stock: sizeStock,
      sizes: deriveSizes(formSizeStock),
      quantity: hasSizes
        ? deriveQuantity(formSizeStock)
        : Math.max(0, Math.floor(Number(formQuantity) || 0)),
      image_url: formImages,
      real_images: formRealImages,
      // Empty lines are dropped; a photo that was removed from REAL_PHOTOS unlinks.
      wear_notes: formWearNotes
        .map((n) => ({ text: n.text.trim(), photo: n.photo && formRealImages.includes(n.photo) ? n.photo : null }))
        .filter((n) => n.text)
        .map((n) => (n.photo ? n : { text: n.text })),
      sku: finalSku || null,
      box: formBox || null,
      condition: formCondition || null,
      // Grade only for worn items (VNDS / USED); DS is always 10 by definition.
      condition_grade:
        formCondition && formCondition !== "DS" && formGrade ? Number(formGrade) : null,
      drop_at: localInputToIso(formDropAt),
      offers_open: formOffersOpen,
      offer_max_discount: offerMax,
    };

    let error = null;
    if (panelMode === "create") {
      const res = await supabase.from("products").insert(payload);
      error = res.error;
    } else if (selectedProduct) {
      const res = await supabase
        .from("products")
        .update(payload)
        .eq("id", selectedProduct.id);
      error = res.error;
    }
    setSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }
    await loadProducts();
    setPanelOpen(false);
    setToast(true);
    setTimeout(() => setToast(false), 2500);
  }

  async function deleteProduct(id: string) {
    setActionError(null);
    const supabase = createClient();
    const { error } = await supabase.from("products").delete().eq("id", id);
    if (error) {
      setActionError(error.message);
      return;
    }
    setDeleteConfirmId(null);
    await loadProducts();
  }

  const totalQty = deriveQuantity(formSizeStock);

  if (loading && products.length === 0) {
    return (
      <div className="flex items-center justify-center py-20">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          Loading products...
        </p>
      </div>
    );
  }

  if (loadError && products.length === 0) {
    return (
      <div className="py-20 text-center">
        <p className="text-sm text-red-500">Error: {loadError}</p>
        <button
          onClick={() => void loadProducts()}
          className="mt-4 border border-black px-4 py-2 text-[11px] uppercase tracking-[0.15em] transition-colors hover:bg-black hover:text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="relative min-h-[calc(100vh-4rem)]">
      {(loadError || actionError) && !panelOpen ? (
        <div className="mb-4 border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-600">
          {actionError ?? loadError}
        </div>
      ) : null}
      <div className="mb-6 flex justify-between">
        <p className="text-[11px] uppercase tracking-[0.2em] text-[#6b7280]">
          // PRODUCTS
        </p>
        <button
          type="button"
          onClick={openCreate}
          className="bg-black px-4 py-2 text-[11px] uppercase tracking-[0.2em] text-white hover:bg-[#222]"
        >
          ADD PRODUCT +
        </button>
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto border border-[#e5e5e5] lg:block">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[#e5e5e5] bg-[#f9fafb]">
              {[
                "IMG",
                "NAME",
                "PRICE",
                "STATUS",
                "QTY",
                "IS_NEW",
                "SLUG",
                "",
              ].map((h) => (
                <th
                  key={h || "del"}
                  className="px-3 py-2 text-left text-[10px] uppercase tracking-[0.15em] text-[#6b7280]"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {products.map((p, i) => (
              <tr
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => openEdit(p)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openEdit(p);
                  }
                }}
                className={cn(
                  "cursor-pointer border-b border-[#f5f5f5]",
                  i % 2 === 1 ? "bg-[#f9fafb]" : "bg-white",
                )}
              >
                <td className="px-3 py-2">
                  <div className="pointer-events-none flex h-10 w-10 items-center justify-center overflow-hidden border border-[#e5e5e5] bg-[#f9fafb]">
                    {p.image_url?.[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.image_url[0]}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-[9px] text-[#d1d5db]">—</span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <span className="font-medium text-[13px] text-[#0a0a0a]">
                    {p.name ?? "—"}
                  </span>
                  {deleteConfirmId === p.id ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-red-500">
                        Confirm delete?
                      </span>
                      <button
                        type="button"
                        onClick={() => void deleteProduct(p.id)}
                        className="text-[11px] uppercase text-red-600"
                      >
                        YES
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(null)}
                        className="text-[11px] uppercase text-[#6b7280]"
                      >
                        NO
                      </button>
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {p.price != null ? `${p.price.toLocaleString("uk-UA")} UAH` : "—"}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge variant="stock" status={p.stock_status} />
                </td>
                <td className="px-3 py-2 tabular-nums">{p.quantity ?? "—"}</td>
                <td className="px-3 py-2">
                  {p.is_new ? (
                    <span className="bg-black px-1.5 py-0.5 text-[9px] text-white">
                      NEW
                    </span>
                  ) : null}
                  {isClassified(p.drop_at) ? (
                    <span className="ml-1 border border-red-600 px-1.5 py-0.5 text-[9px] text-red-600">
                      DROP {kyivStamp(p.drop_at!)}
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-[11px] text-[#9ca3af]">
                  {p.slug ?? "—"}
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteConfirmId(p.id);
                    }}
                    className="text-[#d1d5db] hover:text-red-500"
                    aria-label="Delete"
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile card list */}
      <div className="flex flex-col gap-3 lg:hidden">
        {products.map((p) => (
          <div
            key={p.id}
            onClick={() => openEdit(p)}
            className="flex cursor-pointer items-start gap-3 border border-[#e5e5e5] bg-white p-3 transition-colors hover:bg-[#f9fafb]"
          >
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden border border-[#e5e5e5] bg-[#f9fafb]">
              {p.image_url?.[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image_url[0]} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-[9px] text-[#d1d5db]">—</span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-medium text-[#0a0a0a]">
                  {p.name ?? "—"}
                </span>
                {p.is_new ? (
                  <span className="shrink-0 bg-black px-1.5 py-0.5 text-[8px] text-white">NEW</span>
                ) : null}
                {isClassified(p.drop_at) ? (
                  <span className="shrink-0 border border-red-600 px-1.5 py-0.5 text-[8px] text-red-600">
                    DROP {kyivStamp(p.drop_at!)}
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex items-center gap-3 text-[12px]">
                <span className="tabular-nums text-[#0a0a0a]">
                  {p.price != null ? `${p.price.toLocaleString("uk-UA")} UAH` : "—"}
                </span>
                <StatusBadge variant="stock" status={p.stock_status} />
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-[11px] text-[#9ca3af]">qty: {p.quantity ?? "—"}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (deleteConfirmId === p.id) {
                      void deleteProduct(p.id);
                    } else {
                      setDeleteConfirmId(p.id);
                    }
                  }}
                  className={cn(
                    "text-[10px] uppercase",
                    deleteConfirmId === p.id
                      ? "text-red-500 font-medium"
                      : "text-[#d1d5db] hover:text-red-500"
                  )}
                >
                  {deleteConfirmId === p.id ? "TAP TO CONFIRM" : <Trash2 size={14} />}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div
        className={cn(
          "fixed right-0 top-0 z-50 h-full w-full border-l border-[#e5e5e5] bg-white transition-transform duration-200 lg:w-[480px]",
          panelOpen ? "translate-x-0" : "translate-x-full",
        )}
      >
        {panelOpen ? (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b border-[#e5e5e5] px-6 py-4">
              <span className="font-bold text-[#0a0a0a]">
                {panelMode === "create"
                  ? duplicatedFrom
                    ? "NEW PRODUCT — COPY"
                    : "NEW PRODUCT"
                  : (formName || "Product")}
              </span>
              {panelMode === "edit" && selectedProduct ? (
                <button
                  type="button"
                  onClick={() => openDuplicate(selectedProduct)}
                  className="ml-auto mr-4 flex items-center gap-1.5 border border-[#e5e5e5] px-2.5 py-1.5 text-[10px] uppercase tracking-[0.15em] text-[#0a0a0a] hover:border-black"
                >
                  <Copy size={12} /> Duplicate
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="text-[#6b7280] hover:text-black"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-6">
              {duplicatedFrom ? (
                <p className="border border-[#e5e5e5] bg-[#f9fafb] px-3 py-2 text-[11px] leading-relaxed text-[#6b7280]">
                  Copied from <span className="text-[#0a0a0a]">{duplicatedFrom}</span>. Change the
                  name (e.g. the colour), add photos and check sizes, then save. SKU is new.
                </p>
              ) : null}
              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  name
                </span>
                <input
                  value={formName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <span className="mb-1 flex items-center justify-between text-[10px] uppercase text-[#6b7280]">
                  sku
                  <button
                    type="button"
                    onClick={() =>
                      setFormSku(
                        generateSku(
                          formName,
                          products.filter((x) => x.id !== selectedProduct?.id).map((x) => x.sku),
                        ),
                      )
                    }
                    className="text-[10px] uppercase tracking-[0.15em] text-[#9ca3af] hover:text-black"
                  >
                    generate
                  </button>
                </span>
                <input
                  value={formSku}
                  onChange={(e) => setFormSku(e.target.value)}
                  placeholder="empty → generated on save (MTL-NKMN-123456)"
                  className="w-full border border-[#e5e5e5] px-3 py-2 font-mono text-[12px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10px] uppercase text-[#6b7280]">
                    slug
                  </span>
                  {slugManuallyEdited && formName && (
                    <button
                      type="button"
                      onClick={() => {
                        setFormSlug(toSlug(formName));
                        setSlugManuallyEdited(false);
                      }}
                      className="text-[10px] text-[#9ca3af] underline hover:text-black"
                    >
                      reset to auto
                    </button>
                  )}
                </div>
                <input
                  value={formSlug}
                  onChange={(e) => handleSlugChange(e.target.value)}
                  placeholder="auto-generated from name"
                  className="w-full border border-[#e5e5e5] px-3 py-2 font-mono text-[12px] text-[#6b7280] focus:border-black focus:outline-none focus:ring-0"
                />
                <span className="mt-1 block text-[11px] text-[#9ca3af]">
                  Auto-generated from name. Edit to override.
                </span>
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  price (UAH)
                </span>
                <input
                  type="number"
                  value={formPrice}
                  onChange={(e) => setFormPrice(e.target.value)}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  category
                </span>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value as ProductCategory | "")}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                >
                  <option value="">— select —</option>
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  stock_status
                </span>
                <select
                  value={formStock}
                  onChange={(e) => setFormStock(e.target.value as StockStatus)}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                >
                  {STOCK_OPTIONS.map((o) => (
                    <option key={o} value={o}>
                      {o.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={formIsNew}
                  onChange={(e) => setFormIsNew(e.target.checked)}
                  className="h-4 w-4"
                />
                <span className="text-[10px] uppercase text-[#6b7280]">
                  Mark as NEW arrival
                </span>
              </label>

              {/* DECLASSIFIED drop: hidden behind redaction bars on the site until this time */}
              <div className="border border-[#e5e5e5] p-3">
                <label className="block">
                  <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                    drop_at (declassified drop, your local time)
                  </span>
                  <div className="flex gap-2">
                    <input
                      type="datetime-local"
                      value={formDropAt}
                      onChange={(e) => setFormDropAt(e.target.value)}
                      className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                    />
                    {formDropAt ? (
                      <button
                        type="button"
                        onClick={() => setFormDropAt("")}
                        className="border border-[#e5e5e5] px-3 text-[11px] uppercase text-[#6b7280] hover:border-black hover:text-black"
                      >
                        clear
                      </button>
                    ) : null}
                  </div>
                </label>
                <p className="mt-2 text-[11px] leading-relaxed text-[#6b7280]">
                  {formDropAt && localInputToIso(formDropAt)
                    ? isClassified(localInputToIso(formDropAt))
                      ? `Classified on the site until ${kyivStamp(localInputToIso(formDropAt)!)} Kyiv: photo and name redacted, countdown, NOTIFY_ME in Telegram, not for sale.`
                      : "This time has passed: the product is a normal product."
                    : "Empty = normal product. Set a future time to run it as a DECLASSIFIED drop."}
                </p>
              </div>

              {/* MAKE_OFFER: customers offer a price; you answer in OFFERS */}
              <div className="border border-[#e5e5e5] p-3">
                <label className="flex items-center gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    checked={formOffersOpen}
                    onChange={(e) => setFormOffersOpen(e.target.checked)}
                    className="h-4 w-4"
                  />
                  <span className="text-[10px] uppercase text-[#6b7280]">
                    Offers open (MAKE_OFFER on the site)
                  </span>
                </label>
                {formOffersOpen && (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                      max discount, UAH (step 50)
                    </span>
                    <input
                      type="number"
                      min={50}
                      step={50}
                      value={formOfferMax}
                      onChange={(e) => setFormOfferMax(e.target.value)}
                      className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                    />
                  </label>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-[#6b7280]">
                  {formOffersOpen
                    ? `Customers pick an offer from ${
                        formPrice && Number(formOfferMax) > 0
                          ? `${(Number(formPrice) - Number(formOfferMax)).toLocaleString("uk-UA")} to ${(Number(formPrice) - 50).toLocaleString("uk-UA")} UAH`
                          : "price − max discount to price − 50"
                      } in 50 UAH steps. In-stock items only.`
                    : "Off: no MAKE_OFFER button on this product."}
                </p>
              </div>

              {/* size_stock editor — derives sizes[] and quantity automatically */}
              <div>
                <span className="mb-2 block text-[10px] uppercase text-[#6b7280]">
                  size_stock
                </span>
                <div className="flex flex-col gap-1.5">
                  {formSizeStock.map((entry, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        value={entry.size}
                        onChange={(e) => updateSizeEntry(i, { size: e.target.value })}
                        placeholder="S / 42"
                        className="w-20 border border-[#e5e5e5] px-2 py-1.5 font-mono text-[12px] focus:border-black focus:outline-none focus:ring-0"
                      />
                      <input
                        type="number"
                        min={0}
                        value={entry.qty}
                        onChange={(e) =>
                          updateSizeEntry(i, { qty: Math.max(0, Number(e.target.value)) })
                        }
                        className="w-16 border border-[#e5e5e5] px-2 py-1.5 text-[12px] tabular-nums focus:border-black focus:outline-none focus:ring-0"
                      />
                      <button
                        type="button"
                        onClick={() => removeSizeEntry(i)}
                        className="text-[#d1d5db] hover:text-red-500"
                        aria-label="Remove size"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addSizeEntry}
                    className="mt-0.5 text-left text-[10px] uppercase tracking-[0.15em] text-[#9ca3af] hover:text-black"
                  >
                    + add size
                  </button>
                </div>
                {formSizeStock.length > 0 && (
                  <span className="mt-1.5 block text-[11px] text-[#9ca3af]">
                    total qty: {totalQty} · sizes: {deriveSizes(formSizeStock).join(", ") || "—"}
                  </span>
                )}
                {formSizeStock.length === 0 && (
                  <label className="mt-3 block">
                    <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                      quantity (no sizes)
                    </span>
                    <input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={formQuantity}
                      onChange={(e) => setFormQuantity(e.target.value)}
                      className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                    />
                    <span className="mt-1.5 block text-[11px] text-[#9ca3af]">
                      For one-size items (accessories). Add sizes above for shoes and apparel.
                    </span>
                  </label>
                )}
              </div>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  description
                </span>
                <textarea
                  rows={3}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  materials
                </span>
                <input
                  value={formMaterials}
                  onChange={(e) => setFormMaterials(e.target.value)}
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  weight, kg (used for Nova Poshta delivery cost)
                </span>
                <input
                  inputMode="decimal"
                  value={formWeight}
                  onChange={(e) => setFormWeight(e.target.value)}
                  placeholder="e.g. 1.2"
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  condition
                </span>
                <div className="flex gap-2">
                  <select
                    value={formCondition}
                    onChange={(e) => setFormCondition(e.target.value)}
                    className="min-w-0 flex-1 border border-[#e5e5e5] bg-white px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                  >
                    <option value="">— not set —</option>
                    {CONDITION_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="condition grade"
                    value={formCondition && formCondition !== "DS" ? formGrade : ""}
                    onChange={(e) => setFormGrade(e.target.value)}
                    disabled={!formCondition || formCondition === "DS"}
                    className="w-24 border border-[#e5e5e5] bg-white px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0 disabled:opacity-40"
                  >
                    <option value="">grade</option>
                    {Array.from({ length: 10 }, (_, i) => 10 - i).map((g) => (
                      <option key={g} value={g}>
                        {g}/10
                      </option>
                    ))}
                  </select>
                </div>
              </label>

              <label className="block">
                <span className="mb-1 block text-[10px] uppercase text-[#6b7280]">
                  box
                </span>
                <input
                  value={formBox}
                  onChange={(e) => setFormBox(e.target.value)}
                  placeholder="e.g. Original box"
                  className="w-full border border-[#e5e5e5] px-3 py-2 text-[13px] focus:border-black focus:outline-none focus:ring-0"
                />
              </label>

              <ImageManager
                value={formImages}
                onChange={setFormImages}
                folder={formSlug.trim() || toSlug(formName) || "draft"}
                active={panelOpen}
                onBusy={setImagesBusy}
              />

              <div className="border-t border-[#e5e5e5] pt-4">
                <p className="mb-3 text-[10px] uppercase text-[#6b7280]">
                  // pre_owned
                  <span className="ml-2 normal-case text-[#9ca3af]">
                    the seller&apos;s as-is photos + honest wear notes
                  </span>
                </p>
                <div className="space-y-4">
                  <ImageManager
                    label="real_photos"
                    hint="As-is photos from the seller (no background removal). Shown behind REAL_PHOTOS on the site."
                    value={formRealImages}
                    onChange={setFormRealImages}
                    folder={`${formSlug.trim() || toSlug(formName) || "draft"}/real`}
                    active={panelOpen}
                    onBusy={setRealBusy}
                    primary={false}
                  />
                  <WearNotesEditor
                    value={formWearNotes}
                    onChange={setFormWearNotes}
                    photos={formRealImages}
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={saving || imagesBusy || realBusy}
                onClick={() => void saveProduct()}
                className="mt-6 w-full bg-black py-3 text-[11px] uppercase tracking-[0.3em] text-white hover:bg-[#222] disabled:opacity-50"
              >
                {saving ? "SAVING..." : imagesBusy || realBusy ? "UPLOADING PHOTOS..." : "SAVE PRODUCT"}
              </button>
              {actionError ? (
                <p className="text-xs text-red-500">{actionError}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {toast ? (
        <div className="fixed bottom-6 right-6 z-[60] border border-[#e5e5e5] bg-white px-4 py-3 text-[13px] text-[#0a0a0a]">
          Saved
        </div>
      ) : null}
    </div>
  );
}
