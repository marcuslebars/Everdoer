import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ClipboardCheck, ClipboardPaste, ExternalLink, EyeOff, FileText, History as HistoryIcon, Home, Keyboard, Loader2, Menu as MenuIcon, Monitor, Palette, Plus, Redo2, Settings2, Smartphone, Tablet, Undo2 } from "lucide-react";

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
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { toast } from "@/components/ui/sonner";
import { AddBlockMenu } from "@/components/website/builder/AddBlockMenu";
import { AddPageDialog } from "@/components/website/builder/AddPageDialog";
import { BlockInspector } from "@/components/website/builder/BlockInspector";
import { BlockList } from "@/components/website/builder/BlockList";
import { BuilderPreview, type PreviewDevice } from "@/components/website/builder/BuilderPreview";
import { BuilderAiContext, type BuilderAi } from "@/components/website/builder/ai-context";
import { BuilderUploadsContext, uploadPath, type BuilderUploads } from "@/components/website/builder/uploads-context";
import { UploadsPanel } from "@/components/website/builder/UploadsPanel";
import { AiBlockDialog } from "@/components/website/builder/AiBlockDialog";
import { HeroPanel } from "@/components/website/builder/HeroPanel";
import { ShortcutsDialog, VersionsDialog } from "@/components/website/builder/HistoryDialogs";
import { MenuPanel, PageSettingsPanel } from "@/components/website/builder/PagePanels";
import { FloatPanel, FooterPanel, HeaderPanel, PopupPanel } from "@/components/website/builder/PartsPanels";
import { HomeSettingsPanel } from "@/components/website/builder/SeoPanels";
import { TrackingPanel } from "@/components/website/builder/TrackingPanel";
import { PostEditor, PostsPanel } from "@/components/website/builder/PostsPanel";
import { RedirectsPanel } from "@/components/website/builder/RedirectsPanel";
import { CheckupPanel } from "@/components/website/builder/CheckupPanel";
import { siteCheckup, type CheckupIssue } from "@/lib/site-checkup";
import { StylePanel } from "@/components/website/builder/StylePanel";
import { useCompanies } from "@/lib/api-hooks";
import { useOrg } from "@/lib/org-context";
import { useSettingsCompany } from "@/lib/settings-company";
import { aiWriteBlock, aiWritePost, aiWriteText, deleteUploads, fetchBuilderPreview, fetchUploads, uploadBlockImage, useSaveSiteEdits, useSite, type BuilderDraft, type SiteView, type UploadedImage } from "@/lib/site-api";
import { SITE_BLOCK_LIMITS, type BlockLayout, type CustomBlockType, type CustomSiteBlock, type SiteBlock, type SiteCustomPage } from "@/lib/site-blocks";
import {
  applyTextEdit,
  createBlock,
  createPage,
  duplicateBlock,
  incompleteBlocks,
  insertBlock,
  mergeLayout,
  newBlockId,
  moveBlock,
  pushHistory,
  redo,
  removeBlock,
  removePage,
  startHistory,
  undo,
  updateBlock,
  type History,
  BLOCK_CLIPBOARD_KEY,
  pasteBlock,
} from "@/lib/site-builder";
import { FLOAT_KIND_LABELS, PART_IDS, POPUP_PREVIEW_ID, type SiteTracking } from "@/lib/site-parts";
import { newPost, postStatus, todayInZone, type SitePost } from "@/lib/site-posts";
import { blockFromDraft, pageFromTemplate, type PageTemplate, type SectionPreset, type TemplateContext } from "@/lib/site-templates";
import { cn } from "@/lib/utils";

/** Narrower than this, the builder uses its phone layout (one column, panels as sheets). */
const MIN_WIDTH = 900;
const PREVIEW_DEBOUNCE_MS = 350;
const SETTINGS_HREF = "/settings?section=website";

type Panel = { kind: "block"; id: string } | { kind: "page" } | { kind: "menu" } | { kind: "style" } | { kind: "hero" } | { kind: "header" } | { kind: "footer" } | { kind: "home" } | { kind: "popup" } | { kind: "float" } | { kind: "tracking" } | { kind: "posts" } | { kind: "post"; id: string } | { kind: "redirects" } | { kind: "checkup" } | { kind: "images" } | null;

/** The Tracking row's hint: what's connected. */
/** "3 live, 1 scheduled, 2 draft" for the Posts row. */
function postsHint(posts: SitePost[]): string {
  if (!posts.length) return "Write one";
  const today = todayInZone();
  const n = { live: 0, scheduled: 0, draft: 0 };
  for (const p of posts) n[postStatus(p, today)]++;
  return [`${n.live} live`, n.scheduled ? `${n.scheduled} scheduled` : "", n.draft ? `${n.draft} draft` : ""].filter(Boolean).join(", ");
}

function trackingHint(t: SiteTracking | undefined): string {
  const names = [t?.ga4 && "Analytics", t?.gtm && "Tag Manager", t?.metaPixel && "Pixel"].filter(Boolean);
  return names.length ? names.join(", ") : "Google, Meta";
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window === "undefined" || window.innerWidth >= MIN_WIDTH);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= MIN_WIDTH);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return wide;
}

/** Where this browser keeps the builder's unsaved changes for one company. */
function backupKey(orgId: string, companyId: string): string {
  return `evd:site-builder:draft:${orgId}:${companyId}`;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable));
}

/** What the server sent, as the editor's draft (the pages without their live addresses). */
function draftOf(site: NonNullable<SiteView["site"]>): BuilderDraft {
  return {
    blocks: site.blocks,
    customPages: (site.customPages ?? []).map(({ livePath: _livePath, ...p }) => p),
    menu: site.menu ?? null,
    edits: site.edits ?? {},
    theme: site.theme ?? "auto",
    color: site.color ?? null,
    design: site.design ?? null,
    parts: site.parts ?? null,
    posts: site.posts ?? [],
    blog: site.blog ?? null,
    redirects: site.redirects ?? [],
    notFound: site.notFound ?? null,
  };
}

export default function SiteBuilderPage() {
  const { organizationId } = useOrg();
  const { data: companies, isLoading: companiesLoading } = useCompanies(organizationId);
  const [companyId] = useSettingsCompany(companies ?? []);
  const wide = useWide();

  if (companiesLoading || !companyId) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        {companiesLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : "Add a company first."}
      </div>
    );
  }
  return <Builder key={companyId} orgId={organizationId} companyId={companyId} wide={wide} />;
}

function Builder({ orgId, companyId, wide }: { orgId: string; companyId: string; wide: boolean }) {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useSite(orgId, companyId);
  const save = useSaveSiteEdits(orgId, companyId);
  const site = data?.site ?? null;

  const [history, setHistory] = useState<History<BuilderDraft> | null>(null);
  const [saved, setSaved] = useState<string>("");
  const [pageId, setPageId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  /** Phone layout: the block list or the page itself. */
  const [phoneView, setPhoneView] = useState<"blocks" | "preview">("blocks");
  const [html, setHtml] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmSave, setConfirmSave] = useState<string[] | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aiBlockOpen, setAiBlockOpen] = useState(false);
  const [addPageOpen, setAddPageOpen] = useState(false);
  /** Unsaved changes this browser kept from last time (offered once, on load). */
  const [backupOffer, setBackupOffer] = useState<{ at: number; draft: BuilderDraft } | null>(null);
  const [hasClip, setHasClip] = useState(() => {
    try {
      return Boolean(localStorage.getItem(BLOCK_CLIPBOARD_KEY));
    } catch {
      return false;
    }
  });
  const [confirmDeletePage, setConfirmDeletePage] = useState<SiteCustomPage | null>(null);
  const lastTypingKey = useRef<string | null>(null);
  /** Text typed on the page is already showing there: don't redraw (it would drop the cursor). */
  const skipRedraw = useRef(false);
  /** The owner is typing on the page right now; a redraw waits until they stop. */
  const typingOnPage = useRef(false);
  /** The page shows text we didn't keep (an emptied question): redraw once typing stops. */
  const needRedraw = useRef(false);
  const [redrawTick, setRedrawTick] = useState(0);
  /** Play a block's animation in the preview (after the redraw a change causes). */
  const [play, setPlay] = useState<{ id: string | null; tick: number }>({ id: null, tick: 0 });

  // Load once per company: later refetches (after a save) don't throw away the editor's state.
  useEffect(() => {
    if (!site || history) return;
    const draft = draftOf(site);
    setHistory(startHistory(draft));
    setSaved(JSON.stringify(draft));
    // Changes this browser kept but never saved (closed tab, crash): offer them back.
    try {
      const raw = localStorage.getItem(backupKey(orgId, companyId));
      const backup = raw ? (JSON.parse(raw) as { at?: number; draft?: BuilderDraft }) : null;
      if (backup?.draft && typeof backup.at === "number" && Date.now() - backup.at < 14 * 86_400_000 && JSON.stringify({ ...draft, ...backup.draft }) !== JSON.stringify(draft)) {
        setBackupOffer({ at: backup.at, draft: { ...draft, ...backup.draft } });
      }
    } catch {
      /* storage unavailable */
    }
  }, [site, history, orgId, companyId]);

  const draft = history?.present ?? null;
  const dirty = draft !== null && JSON.stringify(draft) !== saved;
  // Keep unsaved changes in this browser (cleared on save), so a closed tab doesn't lose them.
  useEffect(() => {
    if (!draft || backupOffer) return;
    const t = setTimeout(() => {
      try {
        if (dirty) localStorage.setItem(backupKey(orgId, companyId), JSON.stringify({ at: Date.now(), draft }));
        else localStorage.removeItem(backupKey(orgId, companyId));
      } catch {
        /* full or unavailable: the backup is a nicety */
      }
    }, 800);
    return () => clearTimeout(t);
  }, [draft, dirty, backupOffer, orgId, companyId]);
  const page = pageId ? (draft?.customPages.find((p) => p.id === pageId) ?? null) : null;
  // The page being edited went away (undo past its creation, or deleted): back home.
  useEffect(() => {
    if (pageId && draft && !draft.customPages.some((p) => p.id === pageId)) {
      setPageId(null);
      setPanel(null);
    }
  }, [pageId, draft]);
  const blocks: SiteBlock[] = useMemo(() => (page ? page.blocks : (draft?.blocks ?? [])), [page, draft]);
  const selectedId = panel?.kind === "block" ? panel.id : null;
  const selected = blocks.find((b) => b.id === selectedId) ?? null;

  // While the posts are open, the preview shows the list or the post being written.
  // …and while Redirects is open with the owner's page-not-found page on, that page.
  const previewPostsKey = panel?.kind === "post" ? panel.id : panel?.kind === "posts" && draft?.posts.length ? "@list" : panel?.kind === "redirects" && draft?.notFound ? "@notfound" : null;
  const previewPosts = useMemo(() => (previewPostsKey === "@list" ? { list: true } : previewPostsKey === "@notfound" ? { notFound: true } : previewPostsKey ? { post: previewPostsKey } : {}), [previewPostsKey]);

  // Redraw the preview shortly after each change; a slow, older response never wins.
  const requestNo = useRef(0);
  useEffect(() => {
    if (!draft) return;
    if (skipRedraw.current) {
      skipRedraw.current = false;
      return;
    }
    if (typingOnPage.current) {
      needRedraw.current = true;
      return;
    }
    const n = (requestNo.current += 1);
    setPreviewLoading(true);
    const t = setTimeout(() => {
      fetchBuilderPreview(orgId, companyId, draft, pageId, previewPosts)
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
  }, [draft, pageId, orgId, companyId, redrawTick, previewPosts]);

  const changeDraft = useCallback((update: (d: BuilderDraft) => BuilderDraft, typingKey: string | null = null) => {
    setHistory((h) => {
      if (!h) return h;
      const coalesce = typingKey !== null && typingKey === lastTypingKey.current;
      lastTypingKey.current = typingKey;
      return pushHistory(h, update(h.present), coalesce);
    });
  }, []);

  /** Change the blocks of the page being edited (home or one of the owner's pages). */
  const changeBlocks = useCallback(
    (next: SiteBlock[], typingKey: string | null = null) =>
      changeDraft(
        (d) =>
          pageId
            ? { ...d, customPages: d.customPages.map((p) => (p.id === pageId ? { ...p, blocks: next.filter((b): b is CustomSiteBlock => b.type !== "section") } : p)) }
            : { ...d, blocks: next },
        typingKey,
      ),
    [changeDraft, pageId],
  );

  /** Text typed on the page itself (BuilderPreview → data-edit targets). */
  const onText = useCallback(
    (target: string, value: string) => {
      if (!site) return;
      typingOnPage.current = true;
      setHistory((h) => {
        if (!h) return h;
        const next = applyTextEdit(h.present, target, value, { pageId, faqs: site.faqs ?? [], steps: site.steps ?? [] });
        if (!next) {
          needRedraw.current = true;
          return h;
        }
        if (JSON.stringify(next) === JSON.stringify(h.present)) return h;
        const key = `text:${pageId ?? "home"}:${target}`;
        const coalesce = key === lastTypingKey.current;
        lastTypingKey.current = key;
        skipRedraw.current = true;
        return pushHistory(h, next, coalesce);
      });
    },
    [site, pageId],
  );
  /** A block's handles were dragged on the page: height (0 = fit the content) or width. */
  const onLayout = useCallback(
    (id: string, patch: { minHeight?: number; width?: string }) => {
      const next: Partial<BlockLayout> = {};
      if (patch.minHeight !== undefined) next.minHeight = patch.minHeight || undefined;
      if (patch.width !== undefined) next.width = patch.width === "normal" ? undefined : (patch.width as BlockLayout["width"]);
      if (id === PART_IDS.hero) {
        changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), hero: { ...(d.parts?.hero ?? {}), ...(next.minHeight ? { fullScreen: undefined } : {}), layout: mergeLayout(d.parts?.hero?.layout, next) } } }));
        return;
      }
      const block = blocks.find((b) => b.id === id);
      if (!block) return;
      changeBlocks(blocks.map((b) => (b.id === id ? ({ ...b, layout: mergeLayout(b.layout, next) } as SiteBlock) : b)));
    },
    [blocks, changeBlocks, changeDraft],
  );
  const onTextStart = useCallback(() => {
    typingOnPage.current = true;
  }, []);
  /** Typing in a spot finished: if the page needs to catch up, redraw once they've stopped. */
  const onTextDone = useCallback(() => {
    typingOnPage.current = false;
    lastTypingKey.current = null;
    setTimeout(() => {
      if (!typingOnPage.current && needRedraw.current) {
        needRedraw.current = false;
        setRedrawTick((t) => t + 1);
      }
    }, 600);
  }, []);

  const doUndo = useCallback(() => {
    lastTypingKey.current = null;
    setHistory((h) => (h ? undo(h) : h));
  }, []);
  const doRedo = useCallback(() => {
    lastTypingKey.current = null;
    setHistory((h) => (h ? redo(h) : h));
  }, []);

  // Copy, paste and keyboard shortcuts (docs/site-builder.md → "Editing comfort").
  const copyBlock = useCallback((block: SiteBlock) => {
    if (block.type === "section") return;
    try {
      localStorage.setItem(BLOCK_CLIPBOARD_KEY, JSON.stringify(block));
      setHasClip(true);
      toast.success("Block copied. Paste it on any page with Paste block or ⌘V.");
    } catch {
      toast.error("Couldn't copy the block in this browser.");
    }
  }, []);
  const pasteFromClipboard = useCallback(() => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem(BLOCK_CLIPBOARD_KEY) ?? "null");
    } catch {
      raw = null;
    }
    if (blocks.filter((b) => b.type !== "section").length >= SITE_BLOCK_LIMITS.blocks) return toast.error("This page has as many blocks as it can take.");
    const r = pasteBlock(blocks, raw, selectedId);
    if (!r) return toast.error("Nothing to paste. Copy a block first.");
    changeBlocks(r.blocks);
    setPanel({ kind: "block", id: r.id });
  }, [blocks, selectedId, changeBlocks]);

  const keyRef = useRef<(k: { key: string; meta: boolean; shift: boolean; alt: boolean }) => boolean>(() => false);
  keyRef.current = ({ key, meta, shift, alt }) => {
    const k = key.length === 1 ? key.toLowerCase() : key;
    if (meta && k === "z") {
      if (shift) doRedo();
      else doUndo();
      return true;
    }
    if (meta && k === "y") return doRedo(), true;
    if (meta && k === "s") {
      if (dirty && !save.isPending) onSaveRef.current();
      return true;
    }
    if (meta && k === "v") return pasteFromClipboard(), true;
    if (key === "Escape") return setPanel(null), true;
    if (key === "?") return setShortcutsOpen(true), true;
    const block = panel?.kind === "block" ? selected : null;
    if (!block || block.type === "section") return false;
    if (meta && k === "c") return copyBlock(block), true;
    if (meta && k === "d") {
      const r = duplicateBlock(blocks, block.id);
      changeBlocks(r.blocks);
      if (r.id) setPanel({ kind: "block", id: r.id });
      return true;
    }
    if (key === "Delete" || key === "Backspace") {
      changeBlocks(removeBlock(blocks, block.id));
      setPanel(null);
      toast.success("Block deleted. Undo brings it back.");
      return true;
    }
    if (alt && (key === "ArrowUp" || key === "ArrowDown")) {
      const i = blocks.findIndex((b) => b.id === block.id);
      const j = key === "ArrowUp" ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < blocks.length) changeBlocks(moveBlock(blocks, i, j));
      return true;
    }
    return false;
  };
  const onPreviewKey = useCallback((k: { key: string; meta: boolean; shift: boolean; alt: boolean }) => void keyRef.current(k), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      // Typing in a field: only Save and Escape still work.
      if (isTyping(e.target) && !(meta && e.key.toLowerCase() === "s") && e.key !== "Escape") return;
      if (keyRef.current({ key: e.key, meta, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    const onStorage = (e: StorageEvent) => e.key === BLOCK_CLIPBOARD_KEY && setHasClip(Boolean(e.newValue));
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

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
    changeBlocks(insertBlock(blocks, block, selectedId));
    setPanel({ kind: "block", id: block.id });
  };

  // What the ready-made pages and blocks are filled in from.
  const templateCtx = useMemo<TemplateContext>(
    () => ({
      name: data?.companyName ?? "",
      about: site?.about ?? "",
      services: (site?.services ?? []).map((sv) => ({ label: sv.label, blurb: sv.blurb })),
      faqs: site?.faqs ?? [],
      steps: site?.steps ?? [],
      photos: data?.photos ?? [],
    }),
    [data?.companyName, data?.photos, site?.about, site?.services, site?.faqs, site?.steps],
  );

  // The checkup runs on every change (it's quick and pure).
  const checkup = useMemo<CheckupIssue[]>(
    () =>
      draft && site
        ? siteCheckup({
            blocks: draft.blocks,
            customPages: draft.customPages,
            menu: draft.menu,
            parts: draft.parts,
            posts: draft.posts,
            redirects: draft.redirects,
            targets: (site.linkTargets ?? [{ path: "", label: "" }]).map((t) => t.path),
            hasLogo: Boolean(data?.logoUrl),
            hasPhotos: Boolean(data?.photos.length),
            hasQuote: true,
          })
        : [],
    [draft, site, data?.logoUrl, data?.photos.length],
  );
  const checkupFixes = checkup.filter((i) => i.level === "fix").length;
  const goToIssue = (issue: CheckupIssue) => {
    const w = issue.where;
    if (w.kind === "block") {
      setPageId(w.pageId);
      setPanel({ kind: "block", id: w.id });
    } else if (w.kind === "page") {
      setPageId(w.pageId);
      setPanel({ kind: "page" });
    } else if (w.kind === "post") setPanel({ kind: "post", id: w.id });
    else {
      if (w.panel === "home" || w.panel === "hero") setPageId(null);
      setPanel({ kind: w.panel });
    }
  };

  const addPreset = (preset: SectionPreset) => {
    const block = blockFromDraft(preset.build(templateCtx), newBlockId(blocks.map((b) => b.id)));
    changeBlocks(insertBlock(blocks, block, selectedId));
    setPanel({ kind: "block", id: block.id });
  };

  const addPage = () => setAddPageOpen(true);

  const addPageFrom = (template: PageTemplate) => {
    if (!draft || draft.customPages.length >= SITE_BLOCK_LIMITS.pages) return;
    const { id } = createPage(template.title, draft.customPages);
    const created = pageFromTemplate(template, templateCtx, draft.customPages, id, (taken) => newBlockId(taken));
    changeDraft((d) => ({ ...d, customPages: [...d.customPages, created] }));
    setPageId(created.id);
    setPanel({ kind: "page" });
  };

  const openPage = (id: string | null) => {
    setPageId(id);
    setPanel(id ? { kind: "page" } : null);
  };

  const doSave = async () => {
    if (!draft) return;
    setConfirmSave(null);
    try {
      const view = await save.mutateAsync({
        blocks: draft.blocks,
        customPages: draft.customPages,
        menu: draft.menu,
        edits: draft.edits,
        theme: draft.theme,
        color: draft.color,
        design: draft.design,
        parts: draft.parts,
        posts: draft.posts,
        blog: draft.blog,
        redirects: draft.redirects,
        notFound: draft.notFound,
      });
      // The server cleans what it stores: show exactly that, as a fresh undo point.
      const fresh = view.site ? draftOf(view.site) : draft;
      setHistory((h) => (h ? pushHistory(h, fresh) : startHistory(fresh)));
      setSaved(JSON.stringify(fresh));
      try {
        localStorage.removeItem(backupKey(orgId, companyId));
      } catch {
        /* nothing kept */
      }
      toast.success(view.site?.status === "published" ? "Saved. Your changes are live." : "Saved. Publish your page in Settings when you're ready.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save.");
    }
  };

  const onSaveRef = useRef<() => void>(() => {});
  const onSave = () => {
    if (!draft) return;
    const incomplete = [...incompleteBlocks(draft.blocks), ...draft.customPages.flatMap((p) => incompleteBlocks(p.blocks).map((t) => `${t} (${p.title || "Untitled page"})`))];
    if (incomplete.length) setConfirmSave(incomplete);
    else void doSave();
  };
  onSaveRef.current = onSave;

  const uploadImage = useCallback((file: File) => uploadBlockImage(orgId, companyId, file), [orgId, companyId]);
  // "Your uploads": loaded the first time a picker or the panel asks, then kept up to date here.
  const [uploadList, setUploadList] = useState<UploadedImage[] | null>(null);
  const [uploadsLoading, setUploadsLoading] = useState(false);
  const uploads = useMemo<BuilderUploads>(
    () => ({
      items: uploadList,
      loading: uploadsLoading,
      load: () => {
        setUploadsLoading(true);
        fetchUploads(orgId, companyId)
          .then(setUploadList)
          .catch(() => {
            setUploadList([]);
            toast.error("Couldn't load your uploads.");
          })
          .finally(() => setUploadsLoading(false));
      },
      added: (url) => {
        const p = uploadPath(url);
        if (!p) return;
        setUploadList((prev) => (prev && !prev.some((im) => im.path === p) ? [{ url, path: p, createdAt: new Date().toISOString(), bytes: null, onSite: false }, ...prev] : prev));
      },
      remove: async (paths) => {
        const result = await deleteUploads(orgId, companyId, paths);
        setUploadList((prev) => (prev ? prev.filter((im) => !result.deleted.includes(im.path)) : prev));
        return result;
      },
    }),
    [orgId, companyId, uploadList, uploadsLoading],
  );
  const ai = useMemo<BuilderAi>(() => ({ writeText: (req) => aiWriteText(orgId, companyId, req) }), [orgId, companyId]);
  const onSelect = useCallback(
    (id: string | null) =>
      setPanel(id === PART_IDS.hero ? { kind: "hero" } : id === PART_IDS.header ? { kind: "header" } : id === PART_IDS.footer ? { kind: "footer" } : id ? { kind: "block", id } : null),
    [],
  );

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
  if (!site || !data.canManage || !draft) {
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
  const livePath = (id: string) => site.customPages?.find((p) => p.id === id)?.livePath ?? null;

  let inspector: React.ReactNode = null;
  if (panel?.kind === "block" && selected) {
    inspector = (
      <BlockInspector
        key={selected.id}
        block={selected}
        photos={data.photos}
        settingsHref={SETTINGS_HREF}
        uploadImage={uploadImage}
        siteAnimate={draft.design?.animate ?? null}
        onPlay={() => setPlay((p) => ({ id: selected.id, tick: p.tick + 1 }))}
        onClose={() => setPanel(null)}
        onChange={(patch, typing) => {
          changeBlocks(updateBlock(blocks, selected.id, patch as Partial<SiteBlock>), typing ? `${pageId ?? "home"}:${selected.id}:${Object.keys(patch).join(",")}` : null);
          // Picking an animation shows it once the page has redrawn.
          const next = (patch as { layout?: BlockLayout }).layout?.animate;
          if (next && next !== "none" && next !== selected.layout?.animate) setPlay((p) => ({ id: selected.id, tick: p.tick + 1 }));
        }}
        onCopy={() => copyBlock(selected)}
        onDuplicate={() => {
          const r = duplicateBlock(blocks, selected.id);
          changeBlocks(r.blocks);
          if (r.id) setPanel({ kind: "block", id: r.id });
        }}
        onRemove={() => {
          changeBlocks(removeBlock(blocks, selected.id));
          setPanel(null);
          toast("Block deleted.", { action: { label: "Undo", onClick: doUndo } });
        }}
      />
    );
  } else if (panel?.kind === "hero" && !page) {
    inspector = (
      <HeroPanel
        hero={draft.parts?.hero ?? {}}
        look={(draft.theme && draft.theme !== "auto" ? draft.theme : site.autoLook) as "bold" | "clean" | "classic"}
        currentPhoto={draft.parts?.hero?.photo?.url ?? site.defaultHeroPhoto}
        photos={data.photos}
        uploadImage={uploadImage}
        siteAnimate={draft.design?.animate ?? null}
        onPlay={() => setPlay((p) => ({ id: PART_IDS.hero, tick: p.tick + 1 }))}
        onClose={() => setPanel(null)}
        onChange={(hero, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), hero } }), typing ? "hero" : null)}
      />
    );
  } else if (panel?.kind === "home" && !page) {
    inspector = (
      <HomeSettingsPanel
        seo={draft.parts?.seo ?? {}}
        defaults={site.seoDefaults}
        siteUrl={site.url}
        defaultImage={data.photos[0] ?? data.logoUrl ?? null}
        defaultIcon={data.logoUrl ?? null}
        photos={data.photos}
        uploadImage={uploadImage}
        onClose={() => setPanel(null)}
        onChange={(seo, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), seo } }), typing ? "seo" : null)}
      />
    );
  } else if (panel?.kind === "header") {
    inspector = (
      <HeaderPanel
        header={draft.parts?.header ?? {}}
        companyLogo={data.logoUrl ?? null}
        photos={data.photos}
        uploadImage={uploadImage}
        onClose={() => setPanel(null)}
        onChange={(header, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), header } }), typing ? "header" : null)}
      />
    );
  } else if (panel?.kind === "popup") {
    inspector = (
      <PopupPanel
        popup={draft.parts?.popup}
        photos={data.photos}
        uploadImage={uploadImage}
        onClose={() => setPanel(null)}
        onPreview={() => setPlay((p) => ({ id: POPUP_PREVIEW_ID, tick: p.tick + 1 }))}
        onChange={(popup, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), popup } }), typing ? "popup" : null)}
      />
    );
  } else if (panel?.kind === "checkup") {
    inspector = <CheckupPanel issues={checkup} onGo={goToIssue} onClose={() => setPanel(null)} />;
  } else if (panel?.kind === "redirects") {
    inspector = (
      <RedirectsPanel
        redirects={draft.redirects}
        notFound={draft.notFound}
        targets={site.linkTargets ?? [{ path: "", label: "Home page" }]}
        onClose={() => setPanel(null)}
        onRedirects={(redirects, typing) => changeDraft((d) => ({ ...d, redirects }), typing ? "redirects" : null)}
        onNotFound={(notFound, typing) => changeDraft((d) => ({ ...d, notFound }), typing ? "notFound" : null)}
      />
    );
  } else if (panel?.kind === "posts") {
    inspector = (
      <PostsPanel
        posts={draft.posts}
        blog={draft.blog}
        onClose={() => setPanel(null)}
        onOpen={(id) => setPanel({ kind: "post", id })}
        onNew={() => {
          const post = newPost(draft.posts);
          changeDraft((d) => ({ ...d, posts: [post, ...d.posts] }));
          setPanel({ kind: "post", id: post.id });
        }}
        onBlog={(blog, typing) => changeDraft((d) => ({ ...d, blog }), typing ? "blog" : null)}
      />
    );
  } else if (panel?.kind === "post") {
    const post = draft.posts.find((p) => p.id === panel.id);
    inspector = post ? (
      <PostEditor
        key={post.id}
        post={post}
        others={draft.posts.filter((p) => p.id !== post.id)}
        photos={data.photos}
        uploadImage={uploadImage}
        writePost={(topic) => aiWritePost(orgId, companyId, topic)}
        onBack={() => setPanel({ kind: "posts" })}
        onClose={() => setPanel(null)}
        onDelete={() => {
          changeDraft((d) => ({ ...d, posts: d.posts.filter((p) => p.id !== post.id) }));
          setPanel({ kind: "posts" });
        }}
        onChange={(next, typing) => changeDraft((d) => ({ ...d, posts: d.posts.map((p) => (p.id === next.id ? next : p)) }), typing ? `post:${next.id}` : null)}
      />
    ) : null;
  } else if (panel?.kind === "images") {
    inspector = <UploadsPanel draftText={JSON.stringify(draft)} onClose={() => setPanel(null)} />;
  } else if (panel?.kind === "tracking") {
    inspector = <TrackingPanel tracking={draft.parts?.tracking ?? {}} onClose={() => setPanel(null)} onChange={(tracking) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), tracking } }))} />;
  } else if (panel?.kind === "float") {
    inspector = (
      <FloatPanel
        float={draft.parts?.float}
        hasPhone={site?.hasPhone !== false}
        onClose={() => setPanel(null)}
        onChange={(float, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), float } }), typing ? "float" : null)}
      />
    );
  } else if (panel?.kind === "footer") {
    inspector = <FooterPanel footer={draft.parts?.footer ?? {}} onClose={() => setPanel(null)} onChange={(footer, typing) => changeDraft((d) => ({ ...d, parts: { ...(d.parts ?? {}), footer } }), typing ? "footer" : null)} />;
  } else if (panel?.kind === "page" && page) {
    inspector = (
      <PageSettingsPanel
        key={page.id}
        page={page}
        siteUrl={site.url}
        livePath={livePath(page.id)}
        siteName={data.companyName}
        photos={data.photos}
        uploadImage={uploadImage}
        onClose={() => setPanel(null)}
        onChange={(patch, typing) => changeDraft((d) => ({ ...d, customPages: d.customPages.map((p) => (p.id === page.id ? { ...p, ...patch } : p)) }), typing ? `page:${page.id}:${Object.keys(patch).join(",")}` : null)}
        onRemove={() => setConfirmDeletePage(page)}
      />
    );
  } else if (panel?.kind === "style") {
    inspector = (
      <StylePanel
        theme={draft.theme}
        autoTheme={data.autoTheme}
        color={draft.color}
        design={draft.design}
        onClose={() => setPanel(null)}
        onChange={(patch, typing) => changeDraft((d) => ({ ...d, ...patch }), typing ? `style:${Object.keys(patch).join(",")}` : null)}
      />
    );
  } else if (panel?.kind === "menu") {
    inspector = <MenuPanel menu={draft.menu} pages={draft.customPages} onClose={() => setPanel(null)} onChange={(next, typing) => changeDraft((d) => ({ ...d, menu: next }), typing ? "menu" : null)} />;
  }

  const loadVersion = (version: Partial<BuilderDraft>, savedAt: string) => {
    changeDraft((d) => ({ ...d, ...version }));
    setPanel(null);
    toast.success(`Loaded the version from ${new Date(savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. Save to put it live, or Undo.`);
  };
  const restoreBackup = () => {
    if (!backupOffer) return;
    const restored = backupOffer.draft;
    setBackupOffer(null);
    changeDraft(() => restored);
    toast.success("Your unsaved changes are back.");
  };
  const discardBackup = () => {
    setBackupOffer(null);
    try {
      localStorage.removeItem(backupKey(orgId, companyId));
    } catch {
      /* nothing kept */
    }
  };
  const backupBanner = backupOffer ? (
    <div className="flex flex-wrap items-center gap-2 border-b border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-amber-100" role="status">
      <span className="min-w-0 flex-1">You have changes from {new Date(backupOffer.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} that weren't saved.</span>
      <button type="button" onClick={restoreBackup} className="rounded-md bg-amber-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-amber-200 dark:text-amber-950">
        Bring them back
      </button>
      <button type="button" onClick={discardBackup} className="rounded-md px-2 py-1 text-xs font-medium underline">
        Discard
      </button>
    </div>
  ) : null;
  const pasteButton = hasClip ? (
    <button type="button" onClick={pasteFromClipboard} className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground">
      <ClipboardPaste className="h-3.5 w-3.5" /> Paste block{selected ? " below" : ""}
    </button>
  ) : null;

  // Panels get the AI writing help (the "AI" buttons beside text fields).
  if (inspector) inspector = <BuilderUploadsContext.Provider value={uploads}><BuilderAiContext.Provider value={ai}>{inspector}</BuilderAiContext.Provider></BuilderUploadsContext.Provider>;

  const addWritten = (type: CustomBlockType, fields: Record<string, unknown>) => {
    const base = createBlock(type, blocks.map((b) => b.id));
    const block = { ...base, ...fields, id: base.id } as SiteBlock;
    changeBlocks(insertBlock(blocks, block, selectedId));
    setPanel({ kind: "block", id: block.id });
    toast.success("Drafted. Read it over and change anything before you save.");
  };

  const dialogs = (
    <>
      <AddPageDialog open={addPageOpen} onOpenChange={setAddPageOpen} ctx={templateCtx} onPick={addPageFrom} />
      <AiBlockDialog open={aiBlockOpen} onOpenChange={setAiBlockOpen} write={(type, prompt) => aiWriteBlock(orgId, companyId, { type, prompt })} onWritten={addWritten} />
      <VersionsDialog open={versionsOpen} onOpenChange={setVersionsOpen} orgId={orgId} companyId={companyId} savedAts={site.versions ?? []} onLoad={loadVersion} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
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

      <AlertDialog open={confirmDeletePage !== null} onOpenChange={(open) => !open && setConfirmDeletePage(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{confirmDeletePage?.title || "Untitled page"}"?</AlertDialogTitle>
            <AlertDialogDescription>The page and its menu link go away when you save. You can undo until then.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const id = confirmDeletePage?.id;
                setConfirmDeletePage(null);
                if (!id) return;
                changeDraft((d) => ({ ...d, ...removePage(d, id) }));
                openPage(null);
              }}
            >
              Delete page
            </AlertDialogAction>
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
    </>
  );

  const fixedRow = (text: string) => <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs text-muted-foreground">{text}</p>;
  /** The header and footer (every page): rows like a block's, which open their panels. */
  const partRow = (kind: "header" | "footer" | "popup" | "float" | "tracking" | "posts" | "redirects" | "images", label: string, hint: string) => (
    <button
      type="button"
      onClick={() => setPanel({ kind })}
      className={cn("flex w-full items-center justify-between rounded-md border border-dashed px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary", panel?.kind === kind ? "border-primary bg-primary/5" : "border-border")}
    >
      <span>{label}</span>
      <span className="text-muted-foreground">{hint}</span>
    </button>
  );
  /** The home page's top: a row like a block's, which opens its panel. */
  const heroRow = (
    <button
      type="button"
      onClick={() => setPanel({ kind: "hero" })}
      className={cn("flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary", panel?.kind === "hero" ? "border-primary bg-primary/5" : "border-border")}
    >
      <span>Top of page</span>
      <span className="text-muted-foreground">Photo, buttons, effects</span>
    </button>
  );

  if (!wide) {
    // ── Phone layout: one column (blocks or the page), panels slide up as sheets ──
    return (
      <div className="flex h-[100dvh] flex-col bg-background text-foreground">
        <header className="flex flex-none items-center gap-1 border-b border-border px-2 pb-2 pt-[calc(env(safe-area-inset-top)+8px)]">
          <button type="button" onClick={leave} aria-label="Back to Settings" className="rounded-md p-2 text-muted-foreground hover:bg-secondary">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{data.companyName}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {published ? "Live" : "Not published yet"}
              {dirty ? " · Unsaved" : ""}
            </p>
          </div>
          <button type="button" onClick={doUndo} disabled={!history?.past.length} aria-label="Undo" className="rounded-md p-2 text-muted-foreground disabled:opacity-40">
            <Undo2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={doRedo} disabled={!history?.future.length} aria-label="Redo" className="rounded-md p-2 text-muted-foreground disabled:opacity-40">
            <Redo2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setVersionsOpen(true)} aria-label="Earlier versions" className="rounded-md p-2 text-muted-foreground">
            <HistoryIcon className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setPanel({ kind: "checkup" })} aria-label={`Checkup: ${checkupFixes} to fix, ${checkup.length - checkupFixes} tips`} className="relative rounded-md p-2 text-muted-foreground">
            <ClipboardCheck className="h-5 w-5" />
            {checkupFixes ? <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-red-600" aria-hidden="true" /> : null}
          </button>
          <button type="button" onClick={onSave} disabled={!dirty || save.isPending} className="ml-1 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {published ? "Publish" : "Save"}
          </button>
        </header>
        {backupBanner}

        <div className="flex flex-none items-center gap-2 border-b border-border px-2 py-2">
          <select
            aria-label="Page"
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-2 text-base"
            value={pageId ?? ""}
            onChange={(e) => (e.target.value === "__add" ? addPage() : openPage(e.target.value || null))}
          >
            <option value="">Home page</option>
            {draft.customPages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || "Untitled page"}
                {p.hidden ? " (hidden)" : ""}
              </option>
            ))}
            {draft.customPages.length < SITE_BLOCK_LIMITS.pages ? <option value="__add">+ Add a page</option> : null}
          </select>
          <button type="button" onClick={() => setPanel({ kind: page ? "page" : "home" })} aria-label="Page settings" className="rounded-md border border-border p-2 text-muted-foreground">
            <Settings2 className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setPanel({ kind: "menu" })} aria-label="Menu" className="rounded-md border border-border p-2 text-muted-foreground">
            <MenuIcon className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => setPanel({ kind: "style" })} aria-label="Style" className="rounded-md border border-border p-2 text-muted-foreground">
            <Palette className="h-5 w-5" />
          </button>
          <div className="flex rounded-lg border border-border p-0.5" role="tablist" aria-label="View">
            {(
              [
                ["blocks", "Blocks"],
                ["preview", "Preview"],
              ] as const
            ).map(([v, label]) => (
              <button key={v} type="button" role="tab" aria-selected={phoneView === v} onClick={() => setPhoneView(v)} className={cn("rounded-md px-2.5 py-1.5 text-sm", phoneView === v ? "bg-secondary font-medium text-foreground" : "text-muted-foreground")}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <main className="min-h-0 flex-1 overflow-y-auto">
          {phoneView === "blocks" ? (
            <div className="space-y-1.5 p-3 pb-28">
              <p className="text-xs text-muted-foreground">Tap a block to change it. Hold the handle to drag, or use the arrows.</p>
              {partRow("header", "Header", "Logo, button, strip")}
              {page ? fixedRow("Page title") : heroRow}
              {blocks.length === 0 ? <p className="rounded-md border border-dashed border-border px-2.5 py-3 text-center text-xs text-muted-foreground">No blocks yet. Use Add block below.</p> : null}
              <BlockList
                touch
                blocks={blocks}
                selectedId={selectedId}
                onSelect={(id) => setPanel({ kind: "block", id })}
                onMove={(from, to) => changeBlocks(moveBlock(blocks, from, to))}
                onToggleHidden={(id) => changeBlocks(blocks.map((b) => (b.id === id ? ({ ...b, hidden: !b.hidden } as SiteBlock) : b)))}
              />
              {!page || page.showQuote ? fixedRow("Quote form (always last)") : null}
              {partRow("footer", "Footer", "Text, links, socials")}
              {partRow("popup", "Pop-up", draft.parts?.popup ? (draft.parts.popup.off ? "Off" : "On") : "Add one")}
              {partRow("float", "Floating button", draft.parts?.float ? (draft.parts.float.off ? "Off" : FLOAT_KIND_LABELS[draft.parts.float.kind]) : "Add one")}
              {partRow("tracking", "Tracking", trackingHint(draft.parts?.tracking))}
              {partRow("redirects", "Redirects", draft.redirects.length ? `${draft.redirects.length} old address${draft.redirects.length === 1 ? "" : "es"}` : draft.notFound ? "Not-found page" : "From an old site")}
              {partRow("posts", "Posts", postsHint(draft.posts))}
              {partRow("images", "Your uploads", uploadList ? `${uploadList.length} image${uploadList.length === 1 ? "" : "s"}` : "Images you've added")}
            </div>
          ) : (
            <BuilderPreview fill html={html} loading={previewLoading} device="phone" selectedId={panel?.kind === "hero" || panel?.kind === "header" || panel?.kind === "footer" ? PART_IDS[panel.kind] : selectedId} onSelect={onSelect} onText={onText} onLayout={onLayout} onTextStart={onTextStart} onTextDone={onTextDone} onKey={onPreviewKey} playId={play.id} playTick={play.tick} />
          )}
        </main>

        {phoneView === "blocks" ? (
          <div className="flex-none border-t border-border bg-background px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            <AddBlockMenu sheet onAdd={add} onWrite={() => setAiBlockOpen(true)} ready={{ ctx: templateCtx, onPick: addPreset }} disabled={blocks.filter((b) => b.type !== "section").length >= SITE_BLOCK_LIMITS.blocks} label={selected ? "Add block below" : "Add block"} />
            {pasteButton}
          </div>
        ) : null}

        <Sheet open={Boolean(inspector)} onOpenChange={(open) => !open && setPanel(null)}>
          {/* Inputs at 16px so phones don't zoom in on focus; the panel brings its own close button. */}
          <SheetContent hideClose side="bottom" className="flex h-[92dvh] flex-col rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] [&_input]:text-base [&_select]:text-base [&_textarea]:text-base">
            <SheetTitle className="sr-only">{panel?.kind === "menu" ? "Menu" : panel?.kind === "page" ? "Page settings" : panel?.kind === "style" ? "Style" : panel?.kind === "hero" ? "Top of page" : panel?.kind === "header" ? "Header" : panel?.kind === "footer" ? "Footer" : panel?.kind === "home" ? "Search and sharing" : panel?.kind === "popup" ? "Pop-up" : panel?.kind === "float" ? "Floating button" : panel?.kind === "tracking" ? "Tracking" : panel?.kind === "posts" ? "Posts" : panel?.kind === "post" ? "Post" : panel?.kind === "redirects" ? "Redirects" : panel?.kind === "checkup" ? "Checkup" : panel?.kind === "images" ? "Your uploads" : "Edit block"}</SheetTitle>
            <div className="min-h-0 flex-1">{inspector}</div>
          </SheetContent>
        </Sheet>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* Top bar */}
      <header className="flex h-14 flex-none items-center gap-3 border-b border-border px-3">
        <button type="button" onClick={leave} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Settings
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{data.companyName}</p>
          <p className="text-[11px] text-muted-foreground">
            {published ? "Live" : "Not published yet"}
            {dirty ? " · Unsaved changes" : ""}
          </p>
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
          <button type="button" onClick={() => setVersionsOpen(true)} aria-label="Earlier versions" title="Earlier versions" className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <HistoryIcon className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setShortcutsOpen(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" className="rounded-md p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <Keyboard className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setPanel({ kind: "checkup" })}
            aria-label={`Checkup: ${checkupFixes} to fix, ${checkup.length - checkupFixes} tips`}
            title="Checkup"
            className={cn("relative inline-flex items-center gap-1 rounded-md px-1.5 py-1.5 text-xs font-medium hover:bg-secondary", panel?.kind === "checkup" ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <ClipboardCheck className="h-4 w-4" />
            {checkup.length ? <span className={cn("rounded-full px-1.5 text-[10px] leading-4 text-white", checkupFixes ? "bg-red-600" : "bg-amber-500")}>{checkupFixes || checkup.length}</span> : null}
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
      {backupBanner}

      <div className="flex min-h-0 flex-1">
        {/* Pages + blocks */}
        <aside className="flex w-72 flex-none flex-col border-r border-border">
          <div className="flex-1 overflow-y-auto">
            <div className="space-y-1 border-b border-border px-3 py-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Pages</h2>
              <ul className="space-y-0.5">
                <li>
                  <button type="button" onClick={() => openPage(null)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", pageId === null ? "bg-secondary font-medium" : "hover:bg-secondary/60")}>
                    <Home className="h-4 w-4 text-muted-foreground" /> Home
                  </button>
                </li>
                {draft.customPages.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => openPage(p.id)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", pageId === p.id ? "bg-secondary font-medium" : "hover:bg-secondary/60")}>
                      <FileText className="h-4 w-4 flex-none text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{p.title || "Untitled page"}</span>
                      {p.hidden ? <EyeOff className="h-3.5 w-3.5 text-muted-foreground" aria-label="Hidden" /> : null}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex gap-1.5 pt-1">
                <button type="button" onClick={addPage} disabled={draft.customPages.length >= SITE_BLOCK_LIMITS.pages} className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-secondary disabled:opacity-50">
                  <Plus className="h-3.5 w-3.5" /> Add page
                </button>
                <button type="button" onClick={() => setPanel({ kind: "menu" })} className={cn("inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs font-medium hover:bg-secondary", panel?.kind === "menu" ? "border-primary" : "border-border")}>
                  <MenuIcon className="h-3.5 w-3.5" /> Menu
                </button>
                <button type="button" onClick={() => setPanel({ kind: "style" })} className={cn("inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs font-medium hover:bg-secondary", panel?.kind === "style" ? "border-primary" : "border-border")}>
                  <Palette className="h-3.5 w-3.5" /> Style
                </button>
              </div>
            </div>

            <div className="space-y-1.5 px-3 py-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{page ? page.title || "Untitled page" : "Home page"}</h2>
                <button type="button" onClick={() => setPanel({ kind: page ? "page" : "home" })} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground">
                  <Settings2 className="h-3.5 w-3.5" /> {page ? "Page settings" : "Search and sharing"}
                </button>
              </div>
              <p className="text-xs text-muted-foreground">Drag blocks to move them. Click one to change it, or click any text on the page and type.</p>
              {partRow("header", "Header", "Logo, button, strip")}
              {page ? <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs text-muted-foreground">Page title</p> : heroRow}
              {blocks.length === 0 ? <p className="rounded-md border border-dashed border-border px-2.5 py-3 text-center text-xs text-muted-foreground">No blocks yet. Use Add block below.</p> : null}
              <BlockList
                blocks={blocks}
                selectedId={selectedId}
                onSelect={(id) => setPanel({ kind: "block", id })}
                onMove={(from, to) => changeBlocks(moveBlock(blocks, from, to))}
                onToggleHidden={(id) => changeBlocks(blocks.map((b) => (b.id === id ? ({ ...b, hidden: !b.hidden } as SiteBlock) : b)))}
              />
              {!page || page.showQuote ? <p className="rounded-md bg-secondary/60 px-2.5 py-1.5 text-xs text-muted-foreground">Quote form (always last)</p> : null}
              {partRow("footer", "Footer", "Text, links, socials")}
              {partRow("popup", "Pop-up", draft.parts?.popup ? (draft.parts.popup.off ? "Off" : "On") : "Add one")}
              {partRow("float", "Floating button", draft.parts?.float ? (draft.parts.float.off ? "Off" : FLOAT_KIND_LABELS[draft.parts.float.kind]) : "Add one")}
              {partRow("tracking", "Tracking", trackingHint(draft.parts?.tracking))}
              {partRow("redirects", "Redirects", draft.redirects.length ? `${draft.redirects.length} old address${draft.redirects.length === 1 ? "" : "es"}` : draft.notFound ? "Not-found page" : "From an old site")}
              {partRow("posts", "Posts", postsHint(draft.posts))}
              {partRow("images", "Your uploads", uploadList ? `${uploadList.length} image${uploadList.length === 1 ? "" : "s"}` : "Images you've added")}
            </div>
          </div>
          <div className="border-t border-border p-3">
            <AddBlockMenu onAdd={add} onWrite={() => setAiBlockOpen(true)} ready={{ ctx: templateCtx, onPick: addPreset }} disabled={blocks.filter((b) => b.type !== "section").length >= SITE_BLOCK_LIMITS.blocks} label={selected ? "Add block below" : "Add block"} />
            {pasteButton}
          </div>
        </aside>

        {/* Preview */}
        <main className="min-w-0 flex-1">
          <BuilderPreview html={html} loading={previewLoading} device={device} selectedId={panel?.kind === "hero" || panel?.kind === "header" || panel?.kind === "footer" ? PART_IDS[panel.kind] : selectedId} onSelect={onSelect} onText={onText} onLayout={onLayout} onTextStart={onTextStart} onTextDone={onTextDone} onKey={onPreviewKey} playId={play.id} playTick={play.tick} />
        </main>

        {/* Inspector */}
        {inspector ? <aside className="w-80 flex-none border-l border-border">{inspector}</aside> : null}
      </div>

      {dialogs}
    </div>
  );
}
