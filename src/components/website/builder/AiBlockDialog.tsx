import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/sonner";
import { AI_BLOCK_LABELS, AI_BLOCK_TYPES, AI_LIMITS, type AiBlockType } from "@/lib/site-ai";
import { cn } from "@/lib/utils";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";

/** "Write a block with AI" (docs/site-builder.md → "AI writing help"): a kind of block and a sentence. */
export function AiBlockDialog({
  open,
  onOpenChange,
  write,
  onWritten,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  write: (type: AiBlockType, prompt: string) => Promise<Record<string, unknown>>;
  onWritten: (type: AiBlockType, fields: Record<string, unknown>) => void;
}) {
  const [type, setType] = useState<AiBlockType>("text");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      onWritten(type, await write(type, prompt));
      onOpenChange(false);
      setPrompt("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The writer couldn't help just now.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Write a block with AI
          </DialogTitle>
          <DialogDescription>It drafts the words from what your site already says and what you type here. You can change everything after.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <div className="flex flex-wrap gap-1" role="group" aria-label="Kind of block">
            {AI_BLOCK_TYPES.map((t) => (
              <button key={t} type="button" aria-pressed={type === t} onClick={() => setType(t)} className={cn("rounded-md border px-2 py-1 text-xs font-medium", type === t ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary")}>
                {AI_BLOCK_LABELS[t]}
              </button>
            ))}
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">What's it about?</span>
            <textarea
              className={cn(inputCls, "resize-y")}
              rows={3}
              value={prompt}
              maxLength={AI_LIMITS.prompt}
              placeholder={type === "accordion" ? "Questions people ask about seasonal snow contracts" : "Why homeowners choose us for driveway sealing. We're fully insured."}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <span className="mt-1 block text-[11px] text-muted-foreground">Anything you say here (like "fully insured" or "since 2009") it may use. It won't make up prices, reviews or numbers.</span>
          </label>
          <button type="submit" disabled={busy} className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Write it
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
