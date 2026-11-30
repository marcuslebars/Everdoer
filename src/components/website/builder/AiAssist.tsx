import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/sonner";
import { AI_LIMITS, AI_TEXT_ACTION_LABELS, type AiFieldKind, type AiTextAction } from "@/lib/site-ai";
import { cn } from "@/lib/utils";

import { useBuilderAi } from "./ai-context";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";

/**
 * A small "write with AI" menu beside a text field (docs/site-builder.md → "AI writing help"):
 * rewrite what's there (better, shorter, longer, friendlier, more professional, fix spelling) or,
 * for an empty field, write it from a sentence. The answer replaces the text as one undo step.
 */
export function AiAssist({ value, kind, onResult, className }: { value: string; kind: AiFieldKind; onResult: (text: string) => void; className?: string }) {
  const ai = useBuilderAi();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<AiTextAction | null>(null);
  const [prompt, setPrompt] = useState("");
  if (!ai) return null;
  const run = async (action: AiTextAction) => {
    setBusy(action);
    try {
      const text = await ai.writeText({ action, kind, text: value, prompt: action === "write" ? prompt : undefined });
      onResult(text);
      setOpen(false);
      setPrompt("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The writer couldn't help just now.");
    } finally {
      setBusy(null);
    }
  };
  const has = value.trim().length > 0;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Write with AI" title="Write with AI" className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10", className)}>
          <Sparkles className="h-3 w-3" /> AI
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        {has ? (
          <div className="grid gap-0.5">
            {(Object.keys(AI_TEXT_ACTION_LABELS) as Array<keyof typeof AI_TEXT_ACTION_LABELS>).map((a) => (
              <button key={a} type="button" disabled={busy !== null} onClick={() => void run(a)} className="flex items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-secondary disabled:opacity-50">
                {AI_TEXT_ACTION_LABELS[a]}
                {busy === a ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              </button>
            ))}
            <div className="my-1 border-t border-border" />
          </div>
        ) : null}
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (prompt.trim()) void run("write");
          }}
        >
          <label className="block text-xs font-medium">{has ? "Or write something new" : "What should it say?"}</label>
          <input className={inputCls} value={prompt} maxLength={AI_LIMITS.prompt} placeholder={kind === "heading" ? "Why people pick us for sealing" : "Our seasonal snow contracts"} onChange={(e) => setPrompt(e.target.value)} />
          <button type="submit" disabled={!prompt.trim() || busy !== null} className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
            {busy === "write" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Write it
          </button>
        </form>
        <p className="mt-2 text-[11px] text-muted-foreground">Uses only what your site already says and what you type. Check it before you save.</p>
      </PopoverContent>
    </Popover>
  );
}
