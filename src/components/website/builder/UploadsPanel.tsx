import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Trash2, X } from "lucide-react";

import { toast } from "@/components/ui/sonner";
import type { UploadedImage } from "@/lib/site-api";
import { cn } from "@/lib/utils";

import { useBuilderUploads } from "./uploads-context";

const smallBtn =
  "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const hintCls = "text-xs text-muted-foreground";

type Use = "site" | "draft" | "none";

/** Where an upload is used: the saved site (or a saved version), only this unsaved draft, or nowhere. */
function usageOf(im: UploadedImage, draftText: string): Use {
  if (im.onSite) return "site";
  return draftText.includes(im.path) ? "draft" : "none";
}

const USE_LABEL: Record<Use, string> = {
  site: "On your site",
  draft: "In your changes",
  none: "Not used",
};

function kb(bytes: number | null): string {
  if (bytes == null) return "";
  return bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/**
 * Everything uploaded in the builder (docs/site-builder.md → "Your uploads"): which images the
 * site uses, and deleting the ones nothing uses any more. An image in the saved site, a saved
 * version, or the unsaved changes can't be picked for deleting (and the server re-checks the
 * saved site before it deletes anything).
 */
export function UploadsPanel({
  draftText,
  onClose,
}: {
  draftText: string;
  onClose: () => void;
}) {
  const uploads = useBuilderUploads();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (uploads && !uploads.items && !uploads.loading) uploads.load();
  }, [uploads]);

  const items = useMemo(
    () =>
      (uploads?.items ?? []).map((im) => ({ im, use: usageOf(im, draftText) })),
    [uploads?.items, draftText],
  );
  const unused = items.filter((x) => x.use === "none");
  const pickedNow = [...picked].filter((p) =>
    unused.some((x) => x.im.path === p),
  );

  const toggle = (path: string) => {
    setConfirm(false);
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const doDelete = async () => {
    if (!uploads || !pickedNow.length) return;
    setBusy(true);
    try {
      const { deleted, kept } = await uploads.remove(pickedNow);
      setPicked(new Set());
      setConfirm(false);
      if (deleted.length)
        toast.success(
          `Deleted ${deleted.length} image${deleted.length === 1 ? "" : "s"}.`,
        );
      if (kept.length)
        toast.message(
          `Kept ${kept.length}: your saved site still uses ${kept.length === 1 ? "it" : "them"}.`,
        );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't delete them. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Whole site
          </p>
          <h3 className="truncate text-sm font-semibold text-foreground">
            Your uploads
          </h3>
        </div>
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-secondary"
          onClick={onClose}
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <p className={hintCls}>
          Every image you&apos;ve uploaded for your blocks, pages and posts.
          Pick any of them again with &quot;Your uploads&quot; under a photo.
          Delete the ones nothing uses to keep things tidy.
        </p>
        {!uploads || (uploads.loading && !uploads.items) ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
          </p>
        ) : !items.length ? (
          <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
            Nothing uploaded yet.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">
                {items.length} image{items.length === 1 ? "" : "s"},{" "}
                {unused.length} not used
              </span>
              {unused.length ? (
                <button
                  type="button"
                  className={cn(smallBtn, "ml-auto")}
                  onClick={() => {
                    setConfirm(false);
                    setPicked(new Set(unused.map((x) => x.im.path)));
                  }}
                >
                  Pick all not used
                </button>
              ) : null}
            </div>
            <ul className="grid grid-cols-2 gap-2">
              {items.map(({ im, use }) => {
                const on = picked.has(im.path) && use === "none";
                return (
                  <li
                    key={im.path}
                    className={cn(
                      "overflow-hidden rounded-md border",
                      on
                        ? "border-destructive ring-1 ring-destructive"
                        : "border-border",
                    )}
                  >
                    <div className="relative aspect-[4/3] bg-secondary">
                      <img
                        src={im.url}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                      {use === "none" ? (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`Pick for deleting (${im.path.split("/").pop()})`}
                          onClick={() => toggle(im.path)}
                          className={cn(
                            "absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded border-2 border-white shadow",
                            on ? "bg-destructive text-white" : "bg-black/30",
                          )}
                        >
                          {on ? <Check className="h-3.5 w-3.5" /> : null}
                        </button>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between gap-1 px-2 py-1 text-[11px]">
                      <span
                        className={cn(
                          "font-medium",
                          use === "none"
                            ? "text-amber-700 dark:text-amber-300"
                            : "text-muted-foreground",
                        )}
                      >
                        {USE_LABEL[use]}
                      </span>
                      <span className="text-muted-foreground">
                        {kb(im.bytes)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      {pickedNow.length ? (
        <div className="border-t border-border p-3">
          {confirm ? (
            <div className="space-y-2">
              <p className="text-xs text-foreground">
                Delete {pickedNow.length} image
                {pickedNow.length === 1 ? "" : "s"} for good? This can&apos;t be
                undone.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={cn(
                    smallBtn,
                    "border-destructive bg-destructive text-white hover:bg-destructive/90",
                  )}
                  disabled={busy}
                  onClick={() => void doDelete()}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}{" "}
                  Yes, delete
                </button>
                <button
                  type="button"
                  className={smallBtn}
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  Keep them
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={cn(smallBtn, "w-full justify-center")}
              onClick={() => setConfirm(true)}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete {pickedNow.length} image
              {pickedNow.length === 1 ? "" : "s"}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
