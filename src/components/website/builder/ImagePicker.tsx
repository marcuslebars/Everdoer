import { useRef, useState } from "react";
import { ImagePlus, Loader2 } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import type { BlockImage } from "@/lib/site-blocks";

const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

/** Upload a photo, or pick one of the business's own. */
export function ImagePicker({ onPick, uploadImage, photos, label = "Add a photo" }: { onPick: (img: BlockImage) => void; uploadImage: (f: File) => Promise<string>; photos: string[]; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [choose, setChoose] = useState(false);
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      onPick({ url: await uploadImage(file), alt: "" });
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
          <button type="button" className={smallBtn} onClick={() => setChoose((v) => !v)}>
            {choose ? "Hide your photos" : "Use one of your photos"}
          </button>
        ) : null}
        <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
      </div>
      {choose ? (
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

