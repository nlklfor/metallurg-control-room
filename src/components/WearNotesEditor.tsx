"use client";

import type { Dispatch, SetStateAction } from "react";
import { X } from "lucide-react";
import type { WearNote } from "@/types";

/**
 * WEAR_NOTES for PRE_OWNED objects: short honest lines ("Light creasing / toe
 * box"), each optionally linked to one REAL_PHOTO. On the site, clicking a
 * linked note jumps the gallery to that photo.
 */
export function WearNotesEditor({
  value,
  onChange,
  photos,
}: {
  value: WearNote[];
  onChange: Dispatch<SetStateAction<WearNote[]>>;
  /** The object's real_images, in order. */
  photos: string[];
}) {
  const update = (i: number, patch: Partial<WearNote>) =>
    onChange((prev) => prev.map((n, j) => (j === i ? { ...n, ...patch } : n)));

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10px] uppercase text-[#6b7280]">
          wear_notes {value.length > 0 && `// ${value.length}`}
        </span>
        <button
          type="button"
          onClick={() => onChange((prev) => [...prev, { text: "", photo: null }])}
          className="text-[10px] uppercase text-[#9ca3af] hover:text-black"
        >
          + add_note
        </button>
      </div>

      {value.length === 0 ? (
        <button
          type="button"
          onClick={() => onChange([{ text: "", photo: null }])}
          className="w-full border border-dashed border-[#d4d4d4] px-3 py-3 text-left text-[12px] text-[#9ca3af] hover:border-black hover:text-black"
        >
          No wear notes. Add one, e.g. “Light creasing / toe box”.
        </button>
      ) : (
        <div className="space-y-2">
          {value.map((note, i) => {
            const idx = note.photo ? photos.indexOf(note.photo) : -1;
            return (
              <div key={i} className="flex items-center gap-2">
                <span className="w-5 shrink-0 font-mono text-[11px] text-[#9ca3af]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <input
                  value={note.text}
                  onChange={(e) => update(i, { text: e.target.value })}
                  placeholder="Light creasing / toe box"
                  maxLength={80}
                  className="min-w-0 flex-1 border border-[#e5e5e5] px-2 py-1.5 text-[12px] focus:border-black focus:outline-none focus:ring-0"
                />
                {idx >= 0 && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={note.photo!}
                    alt=""
                    className="h-8 w-8 shrink-0 border border-[#e5e5e5] object-cover"
                  />
                )}
                <select
                  aria-label="Linked real photo"
                  value={idx >= 0 ? String(idx) : ""}
                  onChange={(e) =>
                    update(i, { photo: e.target.value === "" ? null : photos[Number(e.target.value)] })
                  }
                  disabled={photos.length === 0}
                  className="w-24 shrink-0 border border-[#e5e5e5] bg-white px-1.5 py-1.5 text-[12px] focus:border-black focus:outline-none focus:ring-0 disabled:opacity-40"
                >
                  <option value="">no photo</option>
                  {photos.map((_, p) => (
                    <option key={p} value={p}>
                      photo {String(p + 1).padStart(2, "0")}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onChange((prev) => prev.filter((_, j) => j !== i))}
                  className="shrink-0 p-1 text-[#9ca3af] hover:text-black"
                  aria-label="Remove note"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <span className="mt-1 block text-[11px] text-[#9ca3af]">
        Shown under CONDITION_REPORT. A linked note opens that real photo.
      </span>
    </div>
  );
}
