import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import type { BlockImage } from "@/lib/site-blocks";

import { useBuilderUploads } from "./uploads-context";

const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

/** Upload a photo, pick one of the business's own, or reuse one uploaded before ("Your uploads"). */
export function ImagePicker({ onPick, uploadImage, photos, label = "Add a photo" }: { onPick: (img: BlockImage) => void; uploadImage: (f: File) => Promise<string>; photos: string[]; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const uploads = useBuilderUploads();
  const [busy, setBusy] = useState(false);
  const [choose, setChoose] = useState<"photos" | "uploads" | null>(null);
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const url = await uploadImage(file);
      uploads?.added(url);
      onPick({ url, alt: "" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={smallBtn} disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} {busy ? "Uploading…" : label}
        </button>
        {photos.length ? (
          <button type="button" className={smallBtn} aria-pressed={choose === "photos"} onClick={() => setChoose((v) => (v === "photos" ? null : "photos"))}>
            {choose === "photos" ? "Hide your photos" : "Use one of your photos"}
          </button>
        ) : null}
        {uploads ? (
          <button
            type="button"
            className={smallBtn}
            aria-pressed={choose === "uploads"}
            onClick={() => {
              if (choose !== "uploads" && !uploads.items && !uploads.loading) uploads.load();
              setChoose((v) => (v === "uploads" ? null : "uploads"));
            }}
          >
            {choose === "uploads" ? "Hide your uploads" : "Your uploads"}
          </button>
        ) : null}
        <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
      </div>
      {choose === "uploads" && uploads ? (
        uploads.loading && !uploads.items ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading your uploads…
          </p>
        ) : uploads.items?.length ? (
          <div className="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto">
            {uploads.items.map((im) => (
              <button key={im.path} type="button" aria-label="Use this upload" className="aspect-[4/3] overflow-hidden rounded border border-border hover:ring-2 hover:ring-primary" onClick={() => onPick({ url: im.url, alt: "" })}>
                <img src={im.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Nothing uploaded yet. Images you upload here show up for every block and page.</p>
        )
      ) : null}
      {choose === "photos" ? (
        <div className="grid grid-cols-3 gap-1.5">
          {photos.map((url) => (
            <button key={url} type="button" className="aspect-[4/3] overflow-hidden rounded border border-border hover:ring-2 hover:ring-primary" onClick={() => onPick({ url, alt: "" })}>
              <img src={url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

