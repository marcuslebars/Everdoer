import { useRef, useState } from "react";
import { ArrowLeft, Bold, Heading2, Heading3, Italic, Link2, List, ListOrdered, Loader2, Plus, Quote, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { applyPostFormat, DEFAULT_BLOG, formatPostDate, POST_FORMAT_HELP, POST_SLUG_RE, postSlug, postStatus, SITE_POST_LIMITS as L, todayInZone, type PostFormat, type SiteBlog, type SitePost } from "@/lib/site-posts";

const STATUS_LABEL = { draft: "Draft", scheduled: "Scheduled", live: "Live" } as const;
const STATUS_CLS = {
  draft: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  scheduled: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200",
  live: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
} as const;
import { cn } from "@/lib/utils";

import { FocusPicker } from "./FocusPicker";
import { ImagePicker } from "./ImagePicker";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

function Shell({ kicker, title, onClose, onBack, children }: { kicker: string; title: string; onClose: () => void; onBack?: () => void; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-start gap-1.5">
          {onBack ? (
            <button type="button" className="mt-0.5 rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onBack} aria-label="All posts">
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{kicker}</p>
            <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
          </div>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">{children}</div>
    </div>
  );
}

/**
 * The posts (docs/site-builder.md → "Posts"): the list page's title and line, every post (newest
 * first, drafts marked) and "New post". The preview shows the list while this is open.
 */
export function PostsPanel({
  posts,
  blog,
  onBlog,
  onOpen,
  onNew,
  onClose,
}: {
  posts: SitePost[];
  blog: SiteBlog | null;
  onBlog: (next: SiteBlog | null, typing?: boolean) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const b = blog ?? DEFAULT_BLOG;
  const sorted = [...posts].sort((x, y) => (x.date === y.date ? 0 : x.date < y.date ? 1 : -1));
  const today = todayInZone();
  const setBlog = (patch: Partial<SiteBlog>, typing = false) => {
    const next = { ...b, ...patch };
    onBlog(next.title === DEFAULT_BLOG.title && !next.intro ? null : next, typing);
  };
  return (
    <Shell kicker="Site" title="Posts" onClose={onClose}>
      <button type="button" className={cn(smallBtn, "w-full justify-center py-2")} disabled={posts.length >= L.posts} onClick={onNew}>
        <Plus className="h-3.5 w-3.5" /> New post
      </button>
      {sorted.length ? (
        <ul className="space-y-1.5">
          {sorted.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full items-start justify-between gap-2 rounded-md border border-border px-2.5 py-2 text-left hover:bg-secondary" onClick={() => onOpen(p.id)}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">{p.title.replace(/==/g, "") || "Untitled"}</span>
                  <span className="block text-[11px] text-muted-foreground">{formatPostDate(p.date)}</span>
                </span>
                <span className={cn("flex-none rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_CLS[postStatus(p, today)])}>{STATUS_LABEL[postStatus(p, today)]}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Seasonal tips, finished jobs, news. Posts help people find you on Google and give them a reason to come back.</p>
      )}
      <div className="space-y-2 border-t border-border pt-4">
        <label className="block">
          <span className={labelCls}>The posts page's title</span>
          <input className={inputCls} value={b.title} maxLength={L.blogTitle} onChange={(e) => setBlog({ title: e.target.value }, true)} />
        </label>
        <label className="block">
          <span className={labelCls}>A line under it (optional)</span>
          <textarea className={cn(inputCls, "resize-y")} rows={2} maxLength={L.blogIntro} value={b.intro} onChange={(e) => setBlog({ intro: e.target.value }, true)} />
        </label>
        <p className={hintCls}>The posts live at /posts once one is published. Point people there with a "Latest posts" block or a Posts link in the menu.</p>
      </div>
    </Shell>
  );
}

const TOOLS: Array<{ kind: PostFormat; label: string; icon: typeof Bold }> = [
  { kind: "h2", label: "Heading", icon: Heading2 },
  { kind: "h3", label: "Smaller heading", icon: Heading3 },
  { kind: "bold", label: "Bold", icon: Bold },
  { kind: "italic", label: "Italic", icon: Italic },
  { kind: "list", label: "List", icon: List },
  { kind: "numbered", label: "Numbered list", icon: ListOrdered },
  { kind: "quote", label: "Quote", icon: Quote },
  { kind: "link", label: "Link", icon: Link2 },
];

/**
 * One post: title, address, date, cover photo, summary, the text (with a formatting toolbar and
 * photos), Google's description, Draft/Published, delete, and "Write a draft for me".
 */
export function PostEditor({
  post,
  others,
  photos,
  uploadImage,
  writePost,
  onChange,
  onDelete,
  onBack,
  onClose,
}: {
  post: SitePost;
  others: SitePost[];
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  /** AI writing help (null when it's off). */
  writePost: ((topic: string) => Promise<{ title: string; excerpt: string; body: string }>) | null;
  onChange: (next: SitePost, typing?: boolean) => void;
  onDelete: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const body = useRef<HTMLTextAreaElement>(null);
  const [slugText, setSlugText] = useState(post.slug);
  const [topic, setTopic] = useState("");
  const [writing, setWriting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (patch: Partial<SitePost>, typing = false) => onChange({ ...post, ...patch }, typing);
  const taken = others.map((p) => p.slug);

  const format = (kind: PostFormat) => {
    const el = body.current;
    const start = el?.selectionStart ?? post.body.length;
    const end = el?.selectionEnd ?? post.body.length;
    const next = applyPostFormat(post.body, start, end, kind);
    set({ body: next.text.slice(0, L.body) });
    requestAnimationFrame(() => {
      if (!body.current) return;
      body.current.focus();
      body.current.setSelectionRange(next.start, next.end);
    });
  };
  const insertPhoto = (url: string) => {
    const el = body.current;
    const at = el?.selectionEnd ?? post.body.length;
    const before = post.body.slice(0, at).replace(/\s*$/, "");
    const after = post.body.slice(at).replace(/^\s*/, "");
    set({ body: `${before}${before ? "\n\n" : ""}![](${url})${after ? `\n\n${after}` : ""}`.slice(0, L.body) });
  };
  const commitSlug = (raw: string) => {
    const wanted = postSlug(raw || post.title, []);
    const slug = POST_SLUG_RE.test(wanted) && !taken.includes(wanted) ? wanted : postSlug(raw || post.title, taken);
    setSlugText(slug);
    set({ slug });
  };
  const draft = async () => {
    if (!writePost) return;
    setWriting(true);
    try {
      const out = await writePost(topic);
      const slug = post.title === "New post" || !post.title ? postSlug(out.title, taken) : post.slug;
      setSlugText(slug);
      onChange({ ...post, title: post.title === "New post" || !post.title ? out.title : post.title, slug, excerpt: post.excerpt || out.excerpt, body: out.body });
      setTopic("");
      toast.success("Draft written. Read it over and make it yours before publishing.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The writer couldn't help just now.");
    } finally {
      setWriting(false);
    }
  };

  return (
    <Shell kicker="Post" title={post.title.replace(/==/g, "") || "Untitled"} onClose={onClose} onBack={onBack}>
      <div className="flex items-center justify-between rounded-md border border-border p-2.5 text-sm">
        <span>{post.draft ? "Draft: only you can see it" : postStatus(post) === "scheduled" ? `Scheduled: goes live ${formatPostDate(post.date)}` : "Published on your site"}</span>
        <Switch checked={!post.draft} onCheckedChange={(on) => set({ draft: on ? undefined : true })} aria-label="Published" />
      </div>
      <label className="block">
        <span className={labelCls}>Title</span>
        <input
          className={inputCls}
          value={post.title}
          maxLength={L.title}
          onChange={(e) => {
            const title = e.target.value;
            // A post that's never been published follows its title until its address is set by hand.
            const follow = post.draft && post.slug === postSlug(post.title, taken);
            if (follow) setSlugText(postSlug(title, taken));
            set({ title, ...(follow ? { slug: postSlug(title, taken) } : {}) }, true);
          }}
        />
      </label>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <label className="block min-w-0">
          <span className={labelCls}>Address</span>
          <span className="flex items-center rounded-md border border-border bg-background pl-2 text-sm text-muted-foreground focus-within:ring-1 focus-within:ring-primary/50">
            /posts/
            <input className="w-full min-w-0 bg-transparent py-1.5 pr-2 text-foreground focus:outline-none" value={slugText} maxLength={L.slug} aria-label="Address" onChange={(e) => setSlugText(e.target.value)} onBlur={() => commitSlug(slugText)} />
          </span>
        </label>
        <label className="block">
          <span className={labelCls}>Date</span>
          <input type="date" className={inputCls} value={post.date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
        </label>
      </div>
      <p className="-mt-2 text-[11px] text-muted-foreground">Pick a date still to come and publish it to schedule it: it goes live that morning (midnight Eastern time).</p>
      {!post.draft ? <p className="-mt-2 text-[11px] text-muted-foreground">Changing the address of a published post breaks links people already have.</p> : null}

      {writePost ? (
        <div className="space-y-1.5 rounded-md border border-dashed border-border p-2.5">
          <span className="flex items-center gap-1 text-xs font-medium text-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" /> Write a draft for me
          </span>
          <textarea className={cn(inputCls, "resize-y")} rows={2} value={topic} maxLength={500} placeholder="e.g. How to get your lawn ready for spring in Barrie" onChange={(e) => setTopic(e.target.value)} />
          <button type="button" className={smallBtn} disabled={writing} onClick={() => void draft()}>
            {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} {post.body ? "Replace the text with a draft" : "Write it"}
          </button>
          <p className="text-[11px] text-muted-foreground">Written from your business details only. Check it before you publish.</p>
        </div>
      ) : null}

      <div className="space-y-2">
        <span className={labelCls}>Cover photo (optional)</span>
        {post.cover ? (
          <>
            <FocusPicker url={post.cover.url} focus={post.cover.focus} onChange={(f) => set({ cover: { ...post.cover!, focus: f } })} />
            <input className={inputCls} value={post.cover.alt} maxLength={140} placeholder="Describe the photo (for screen readers)" aria-label="Describe the cover photo" onChange={(e) => set({ cover: { ...post.cover!, alt: e.target.value } }, true)} />
            <button type="button" className={smallBtn} onClick={() => set({ cover: undefined })}>
              <X className="h-3 w-3" /> Remove the photo
            </button>
          </>
        ) : (
          <ImagePicker label="Add a cover photo" uploadImage={uploadImage} photos={photos} onPick={(cover) => set({ cover })} />
        )}
      </div>

      <label className="block">
        <span className={labelCls}>Summary</span>
        <textarea className={cn(inputCls, "resize-y")} rows={2} maxLength={L.excerpt} value={post.excerpt} placeholder="One or two lines for the list of posts" onChange={(e) => set({ excerpt: e.target.value }, true)} />
      </label>

      <div>
        <span className={labelCls} id="post-body-label">
          Text
        </span>
        <div className="flex flex-wrap gap-0.5 rounded-t-md border border-b-0 border-border bg-secondary/50 p-1" role="toolbar" aria-label="Formatting">
          {TOOLS.map((t) => (
            <button key={t.kind} type="button" className="rounded p-1.5 text-muted-foreground hover:bg-background hover:text-foreground" title={t.label} aria-label={t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => format(t.kind)}>
              <t.icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
        <textarea
          ref={body}
          aria-labelledby="post-body-label"
          className={cn(inputCls, "min-h-[280px] resize-y rounded-t-none font-mono text-[13px] leading-relaxed")}
          value={post.body}
          maxLength={L.body}
          onChange={(e) => set({ body: e.target.value }, true)}
        />
        <div className="mt-1 flex items-start justify-between gap-2">
          <details className="text-[11px] text-muted-foreground">
            <summary className="cursor-pointer">How formatting works</summary>
            <ul className="mt-1 space-y-0.5">
              {POST_FORMAT_HELP.map(([code, what]) => (
                <li key={code}>
                  <code className="rounded bg-secondary px-1">{code}</code> {what}
                </li>
              ))}
            </ul>
          </details>
          <span className="flex-none text-[11px] text-muted-foreground">
            {post.body.length.toLocaleString()} / {L.body.toLocaleString()}
          </span>
        </div>
        <div className="mt-2">
          <ImagePicker label="Add a photo to the text" uploadImage={uploadImage} photos={photos} onPick={(img) => insertPhoto(img.url)} />
        </div>
      </div>

      <label className="block">
        <span className={labelCls}>Description in Google (optional)</span>
        <textarea className={cn(inputCls, "resize-y")} rows={2} maxLength={L.description} value={post.description ?? ""} placeholder={post.excerpt || "Uses the summary"} onChange={(e) => set({ description: e.target.value || undefined }, true)} />
      </label>

      {confirmDelete ? (
        <div className="space-y-2 rounded-md border border-red-300 p-2.5 text-sm dark:border-red-800">
          <p>Delete this post? Undo brings it back until you leave the builder.</p>
          <div className="flex gap-2">
            <button type="button" className={cn(smallBtn, "border-red-300 text-red-700")} onClick={onDelete}>
              <Trash2 className="h-3 w-3" /> Delete
            </button>
            <button type="button" className={smallBtn} onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={cn(smallBtn, "text-red-600")} onClick={() => setConfirmDelete(true)}>
          <Trash2 className="h-3 w-3" /> Delete the post
        </button>
      )}
    </Shell>
  );
}
