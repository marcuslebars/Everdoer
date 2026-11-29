import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ExternalLink, Loader2, Monitor, MousePointerClick, Redo2, Smartphone, Tablet, Undo2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/sonner";
import { AddBlockMenu } from "@/components/website/builder/AddBlockMenu";
import { BlockInspector } from "@/components/website/builder/BlockInspector";
import { BlockList } from "@/components/website/builder/BlockList";
import { BuilderPreview, type PreviewDevice } from "@/components/website/builder/BuilderPreview";
import { useCompanies } from "@/lib/api-hooks";
import { useOrg } from "@/lib/org-context";
import { useSettingsCompany } from "@/lib/settings-company";
import { fetchBuilderPreview, uploadBlockImage, useSaveSiteEdits, useSite } from "@/lib/site-api";
import type { CustomBlockType, SiteBlock } from "@/lib/site-blocks";
import {
  createBlock,
  duplicateBlock,
  incompleteBlocks,
  insertBlock,
  moveBlock,
  pushHistory,
  redo,
  removeBlock,
  startHistory,
  undo,
  updateBlock,
  type History,
} from "@/lib/site-builder";
import { cn } from "@/lib/utils";

/** Narrower than this, the builder asks for a bigger screen (phones keep Settings → Your website). */
const MIN_WIDTH = 900;
const PREVIEW_DEBOUNCE_MS = 350;
const SETTINGS_HREF = "/settings?section=website";

function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= MIN_WIDTH);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= MIN_WIDTH);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return wide;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
}

export default function SiteBuilderPage() {
  const { organizationId } = useOrg();
  const { data: companies, isLoading: companiesLoading } = useCompanies(organizationId);
  const [companyId] = useSettingsCompany(companies ?? []);
  const wide = useWide();

  if (!wide) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <MousePointerClick className="h-8 w-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">The website builder needs a bigger screen</h1>
        <p className="max-w-sm text-sm text-muted-foreground">Open it on a computer or tablet. On your phone you can still change your page's words, sections and photos in Settings.</p>
        <Link to={SETTINGS_HREF} className="text-sm font-medium text-primary underline">
          Go to Settings → Your website
        </Link>
      </div>
    );
  }
  if (companiesLoading || !companyId) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        {companiesLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : "Add a company first."}
      </div>
    );
  }
  return <Builder key={companyId} orgId={organizationId} companyId={companyId} />;
}

function Builder({ orgId, companyId }: { orgId: string; companyId: string }) {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useSite(orgId, companyId);
  const save = useSaveSiteEdits(orgId, companyId);
  const site = data?.site ?? null;

  const [history, setHistory] = useState<History | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const [html, setHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmSave, setConfirmSave] = useState<string[] | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const lastTypingKey = useRef<string | null>(null);

  // Load once per company: later refetches (after a save) don't throw away the editor's state.
  useEffect(() => {
    if (!site || history) return;
    setHistory(startHistory(site.blocks));
    setSaved(JSON.stringify(site.blocks));
  }, [site, history]);

  const blocks = useMemo(() => history?.present ?? [], [history]);
  const dirty = history !== null && JSON.stringify(blocks) !== saved;
  const selected = blocks.find((b) => b.id === selectedId) ?? null;

  // Redraw the preview shortly after each change; a slow, older response never wins.
  const requestNo = useRef(0);
  useEffect(() => {
    if (!history) return;
    const n = (requestNo.current += 1);
    setPreviewLoading(true);
    const t = setTimeout(() => {
      fetchBuilderPreview(orgId, companyId, blocks)
        .then((next) => {
          if (n === requestNo.current) setHtml(next);
        })
        .catch((err) => {
          if (n === requestNo.current) toast.error(err instanceof Error ? err.message : "Couldn't update the preview.");
        })
        .finally(() => {
          if (n === requestNo.current) setPreviewLoading(false);
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [blocks, history, orgId, companyId]);

  const change = useCallback((next: SiteBlock[], typingKey: string | null = null) => {
    setHistory((h) => {
      if (!h) return h;
      const coalesce = typingKey !== null && typingKey === lastTypingKey.current;
      lastTypingKey.current = typingKey;
      return pushHistory(h, next, coalesce);
    });
  }, []);

  const doUndo = useCallback(() => {
    lastTypingKey.current = null;
    setHistory((h) => (h ? undo(h) : h));
  }, []);
  const doRedo = useCallback(() => {
    lastTypingKey.current = null;
    setHistory((h) => (h ? redo(h) : h));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || isTyping(e.target)) return;
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doUndo, doRedo]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const add = (type: CustomBlockType) => {
    const block = createBlock(type, blocks.map((b) => b.id));
    change(insertBlock(blocks, block, selectedId));
    setSelectedId(block.id);
  };

  const doSave = async () => {
    setConfirmSave(null);
    try {
      const view = await save.mutateAsync({ blocks });
      const fresh = view.site?.blocks ?? blocks;
      // The server cleans what it stores: show exactly that, as a fresh undo point.
      setHistory((h) => (h ? pushHistory(h, fresh) : startHistory(fresh)));
      setSaved(JSON.stringify(fresh));
      if (selectedId && !fresh.some((b) => b.id === selectedId)) setSelectedId(null);
      toast.success(view.site?.status === "published" ? "Saved. Your changes are live." : "Saved. Publish your page in Settings when you're ready.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    }
  };

  const onSave = () => {
    const incomplete = incompleteBlocks(blocks);
    if (incomplete.length) setConfirmSave(incomplete);
    else void doSave();
  };

  const uploadImage = useCallback((file: File) => uploadBlockImage(orgId, companyId, file), [orgId, companyId]);
  const onSelect = useCallback((id: string | null) => setSelectedId(id), []);

  if (isLoading || (site && !history)) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 text-sm">
        <p className="text-destructive">{error instanceof Error ? error.message : "Couldn't load your website."}</p>
        <button className="underline" onClick={() => refetch()}>
          Retry
        </button>
      </div>
    );
  }
  if (!site || !data.canManage) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <p>{!site ? `${data.companyName} doesn't have a page yet. Build it in Settings first.` : "Only owners and admins can change the website."}</p>
        <Link to={SETTINGS_HREF} className="font-medium text-primary underline">
          Go to Settings → Your website
        </Link>
      </div>
    );
  }

  const leave = () => (dirty ? setConfirmLeave(true) : navigate(SETTINGS_HREF));
  const published = site.status === "published";

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* Top bar */}
      <header className="flex h-14 flex-none items-center gap-3 border-b border-border px-3">
        <button type="button" onClick={leave} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Settings
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{data.companyName}</p>
          <p className="text-[11px] text-muted-foreground">{published ? "Live" : "Not published yet"}{dirty ? " · Unsaved changes" : ""}</p>
        </div>
        <div className="mx-auto flex items-center gap-0.5 rounded-lg border border-border p-0.5">
          {(
            [
              ["desktop", Monitor, "Computer"],
              ["tablet", Tablet, "Tablet"],
              ["phone", Smartphone, "Phone"],
            ] as const
          ).map(([d, Icon, label]) => (
            <button key={d} type="button" onClick={() => setDevice(d)} aria-label={`Preview on a ${label.toLowerCase()}`} aria-pressed={device === d} className={cn("rounded-md p-1.5", device === d ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onClick={doUndo} disabled={!history?.past.length} aria-label="Undo" className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40">
            <Undo2 className="h-4 w-4" />
          </button>
          <button type="button" onClick={doRedo} disabled={!history?.future.length} aria-label="Redo" className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40">
            <Redo2 className="h-4 w-4" />
          </button>
        </div>
        {published ? (
          <a href={site.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
            <ExternalLink className="h-4 w-4" /> Live page
          </a>
        ) : null}
        <button type="button" onClick={onSave} disabled={!dirty || save.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {published ? "Publish changes" : "Save"}
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Blocks */}
        <aside className="flex w-72 flex-none flex-col border-r border-border">
          <div className="space-y-1 px-3 pb-2 pt-3">
            <h2 className="text-sm font-semibold">Your page</h2>
            <p className="text-xs text-muted-foreground">Drag blocks to move them. Click one, here or on the page, to change it.</p>
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
            <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs text-muted-foreground">Top of the page (headline and buttons)</p>
            <BlockList
              blocks={blocks}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onMove={(from, to) => change(moveBlock(blocks, from, to))}
              onToggleHidden={(id) => change(blocks.map((b) => (b.id === id ? ({ ...b, hidden: !b.hidden } as SiteBlock) : b)))}
            />
            <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs text-muted-foreground">Quote form (always last)</p>
          </div>
          <div className="border-t border-border p-3">
            <AddBlockMenu onAdd={add} label={selected ? "Add block below" : "Add block"} />
          </div>
        </aside>

        {/* Preview */}
        <main className="min-w-0 flex-1">
          <BuilderPreview html={html} loading={previewLoading} device={device} selectedId={selectedId} onSelect={onSelect} />
        </main>

        {/* Inspector */}
        {selected ? (
          <aside className="w-80 flex-none border-l border-border">
            <BlockInspector
              key={selected.id}
              block={selected}
              photos={data.photos}
              settingsHref={SETTINGS_HREF}
              uploadImage={uploadImage}
              onClose={() => setSelectedId(null)}
              onChange={(patch, typing) => change(updateBlock(blocks, selected.id, patch as Partial<SiteBlock>), typing ? `${selected.id}:${Object.keys(patch).join(",")}` : null)}
              onDuplicate={() => {
                const r = duplicateBlock(blocks, selected.id);
                change(r.blocks);
                if (r.id) setSelectedId(r.id);
              }}
              onRemove={() => {
                change(removeBlock(blocks, selected.id));
                setSelectedId(null);
                toast("Block deleted.", { action: { label: "Undo", onClick: doUndo } });
              }}
            />
          </aside>
        ) : null}
      </div>

      <AlertDialog open={confirmSave !== null} onOpenChange={(open) => !open && setConfirmSave(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Some blocks aren't finished</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmSave?.length === 1 ? `"${confirmSave[0]}" has nothing to show yet` : `${confirmSave?.length} blocks have nothing to show yet (${confirmSave?.join(", ")})`}. If you save now, they'll be removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doSave()}>Save anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>Your changes to the page will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={() => navigate(SETTINGS_HREF)}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
