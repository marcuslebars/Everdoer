import { useState } from "react";
import { History, Loader2 } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { fetchSiteVersions, type BuilderDraft } from "@/lib/site-api";

const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Earlier saves (docs/site-builder.md → "Editing comfort"): pick one and it loads into the editor
 * as one more undo step. Nothing on the live site changes until the owner saves.
 */
export function VersionsDialog({
  open,
  onOpenChange,
  orgId,
  companyId,
  savedAts,
  onLoad,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  companyId: string;
  /** When each earlier save was made, newest first. */
  savedAts: string[];
  onLoad: (draft: Partial<BuilderDraft>, savedAt: string) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  const load = async (i: number) => {
    setBusy(i);
    try {
      const versions = await fetchSiteVersions(orgId, companyId);
      const v = versions[i];
      if (!v) throw new Error("That version isn't there any more.");
      onLoad(v.draft, v.savedAt);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load that version.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Earlier versions</DialogTitle>
          <DialogDescription>Your last {savedAts.length || ""} saves. Loading one puts it in the editor; your live site only changes when you save again, and Undo takes you back.</DialogDescription>
        </DialogHeader>
        {savedAts.length ? (
          <ul className="max-h-80 space-y-1.5 overflow-y-auto">
            {savedAts.map((at, i) => (
              <li key={`${at}-${i}`} className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <span className="inline-flex items-center gap-2">
                  <History className="h-4 w-4 text-muted-foreground" />
                  {i === 0 ? "Before your last save" : `Saved ${when(at)}`}
                  {i === 0 ? <span className="text-xs text-muted-foreground">({when(at)})</span> : null}
                </span>
                <button type="button" className={smallBtn} disabled={busy !== null} onClick={() => void load(i)}>
                  {busy === i ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Load
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No earlier versions yet. Each time you save, the version before it is kept here (the last 10).</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ["⌘/Ctrl + S", "Save"],
  ["⌘/Ctrl + Z", "Undo"],
  ["⌘/Ctrl + Shift + Z", "Redo"],
  ["⌘/Ctrl + C", "Copy the selected block"],
  ["⌘/Ctrl + V", "Paste a copied block (on any page)"],
  ["⌘/Ctrl + D", "Duplicate the selected block"],
  ["Delete", "Delete the selected block"],
  ["Alt + ↑ / ↓", "Move the selected block"],
  ["Esc", "Close the panel"],
  ["?", "Show these shortcuts"],
];

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>They work anywhere in the builder except while you're typing.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="contents">
              <dt>
                <kbd className="rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs">{keys}</kbd>
              </dt>
              <dd className="text-muted-foreground">{what}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
