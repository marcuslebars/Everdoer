/** The drag-and-drop site builder screen (docs/site-builder.md): helpers, editing, preview, saving. */
import type { SiteParts } from "@/lib/site-parts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Whole-screen flows (render the builder, click through panels, save) take ~3 s each here and
// about twice that on a busy CI runner; the 5 s default timed them out there.
vi.setConfig({ testTimeout: 20_000 });

import type { SiteView } from "@/lib/site-api";
import type { SiteBlock, SiteEditsDraft } from "@/lib/site-blocks";
import {
  blockProblem,
  createBlock,
  duplicateBlock,
  incompleteBlocks,
  insertBlock,
  moveBlock,
  newBlockId,
  pushHistory,
  redo,
  removeBlock,
  startHistory,
  undo,
  applyTextEdit,
  withPreviewScript,
} from "@/lib/site-builder";

const save = vi.fn();
const preview = vi.fn();
const upload = vi.fn();
const aiText = vi.fn();
const aiBlock = vi.fn();
const aiPost = vi.fn();
const listUploads = vi.fn();
const removeUploads = vi.fn();
let siteView: SiteView;

vi.mock("@/components/ui/sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
vi.mock("@/lib/org-context", () => ({ useOrg: () => ({ organizationId: "org-1", companyId: "co-1" }) }));
vi.mock("@/lib/api-hooks", () => ({ useCompanies: () => ({ data: [{ id: "co-1", name: "Northshore" }], isLoading: false }) }));
vi.mock("@/lib/site-api", () => ({
  useSite: () => ({ data: siteView, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
  useSaveSiteEdits: () => ({ mutateAsync: save, isPending: false }),
  fetchBuilderPreview: (...args: unknown[]) => preview(...args),
  uploadBlockImage: (...args: unknown[]) => upload(...args),
  aiWriteText: (...args: unknown[]) => aiText(...args),
  aiWriteBlock: (...args: unknown[]) => aiBlock(...args),
  aiWritePost: (...args: unknown[]) => aiPost(...args),
  fetchUploads: (...args: unknown[]) => listUploads(...args),
  deleteUploads: (...args: unknown[]) => removeUploads(...args),
}));

import SiteBuilderPage from "@/screens/SiteBuilderPage";

const sections: SiteBlock[] = (["services", "steps", "photos", "about", "reviews", "faqs"] as const).map((s) => ({ id: `s-${s}`, type: "section", section: s, hidden: false }));

function view(blocks: SiteBlock[] = sections, over: Partial<NonNullable<SiteView["site"]>> = {}): SiteView {
  return {
    companyId: "co-1",
    companyName: "Northshore Snow",
    hasWebsite: false,
    canManage: true,
    logoUrl: null,
    photos: ["https://cdn.example/p1.jpg"],
    maxPhotos: 6,
    domainsEnabled: false,
    style: { theme: "auto", color: null },
    autoTheme: "bold",
    site: {
      slug: "northshore",
      status: "published",
      url: "https://pages.example/northshore",
      blocks,
      blocksCustomised: false,
      customPages: [],
      menu: null,
      edits: {},
      faqs: [{ question: "Do you salt?", answer: "Yes." }],
      steps: [
        { title: "Call", text: "Tell us" },
        { title: "Book", text: "Pick a time" },
      ],
      ...over,
    } as NonNullable<SiteView["site"]>,
  };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/website/builder"]}>
      <SiteBuilderPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, "innerWidth", { value: 1400, configurable: true, writable: true });
  siteView = view();
  save.mockReset().mockImplementation(async ({ blocks, customPages, menu, edits }: { blocks: SiteBlock[]; customPages: unknown[]; menu: unknown; edits: unknown }) =>
    view(blocks, { customPages: (customPages as Array<Record<string, unknown>>).map((p) => ({ ...p, livePath: p.hidden ? null : p.path })) as never, menu: menu as never, edits: edits as never }),
  );
  preview.mockReset().mockResolvedValue("<!doctype html><html><body><main>page</main></body></html>");
  upload.mockReset().mockResolvedValue("https://cdn.example/new.jpg");
});

describe("helpers", () => {
  it("ids, insert, move, duplicate, delete (built-ins can't be deleted)", () => {
    expect(newBlockId(["b-000000"], () => 0.5)).not.toBe("b-000000");
    const text = createBlock("text", sections.map((b) => b.id));
    let list = insertBlock(sections, text, "s-services");
    expect(list[1].id).toBe(text.id);
    list = moveBlock(list, 1, 3);
    expect(list[3].id).toBe(text.id);
    const dup = duplicateBlock(list, text.id);
    expect(dup.blocks).toHaveLength(8);
    expect(dup.blocks[4]).toMatchObject({ type: "text", body: "Write something here." });
    expect(duplicateBlock(list, "s-faqs").id).toBeNull();
    expect(removeBlock(list, "s-faqs")).toHaveLength(7);
    expect(removeBlock(list, text.id)).toHaveLength(6);
  });

  it("knows what a block still needs", () => {
    expect(blockProblem(createBlock("gallery", []))).toMatch(/photo/);
    expect(blockProblem(createBlock("video", []))).toMatch(/YouTube/);
    expect(blockProblem({ ...(createBlock("video", []) as object), url: "https://youtu.be/dQw4w9WgXcQ" } as unknown as SiteBlock)).toBeNull();
    expect(blockProblem(createBlock("text", []))).toBeNull();
    expect(incompleteBlocks([...sections, createBlock("embed", [])])).toEqual(["Custom code"]);
  });

  it("undo/redo, with typing merged into one step", () => {
    const a = sections;
    const b = moveBlock(a, 0, 1);
    const c = moveBlock(b, 0, 2);
    let h = pushHistory(startHistory(a), b);
    h = pushHistory(h, c, true); // typing: replaces the last step
    expect(h.past).toEqual([a]);
    h = undo(h);
    expect(h.present).toBe(a);
    h = redo(h);
    expect(h.present).toBe(c);
  });

  it("the preview script goes before </body>", () => {
    expect(withPreviewScript("<html><body><p>x</p></body></html>")).toMatch(/<p>x<\/p><script>\(function\(\)\{[\s\S]*<\/script><\/body><\/html>$/);
  });
});

describe("the screen", () => {
  it("lists the blocks between the fixed top and quote form, and previews the draft", async () => {
    renderPage();
    expect(screen.getByText("Services and prices")).toBeInTheDocument();
    expect(screen.getByText(/Quote form \(always last\)/)).toBeInTheDocument();
    await waitFor(() => expect(preview).toHaveBeenCalledWith("org-1", "co-1", { blocks: sections, customPages: [], menu: null, edits: {}, theme: "auto", color: null, design: null, parts: null, posts: [], blog: null, redirects: [], notFound: null }, null, {}));
    const frame = await screen.findByTitle("Page preview");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  });

  it("add a block, edit it, undo, then save what the server returns", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Text A heading and paragraphs/ }));
    // The new block is selected and editable.
    const heading = screen.getByDisplayValue("A heading");
    fireEvent.change(heading, { target: { value: "Family run" } });
    fireEvent.change(screen.getByDisplayValue("Family run"), { target: { value: "Family run since 2009" } });
    expect(screen.getAllByText("Family run since 2009").length).toBeGreaterThan(0);
    // Typing was one step: one undo goes back to "A heading".
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByDisplayValue("A heading")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));

    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const saved = save.mock.calls[0][0].blocks as SiteBlock[];
    expect(saved).toHaveLength(7);
    expect(saved.find((b) => b.type === "text")).toMatchObject({ heading: "Family run since 2009" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish changes" })).toBeDisabled());
  });

  it("an unfinished block asks before saving", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Photo gallery/ }));
    expect(screen.getByText(/Add at least one photo\. It won't show until then\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/"Gallery" has nothing to show yet/)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
  });

  it("gallery photos: upload or pick one of the business's photos", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Photo gallery/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Use one of your photos" })[0]);
    fireEvent.click(screen.getAllByRole("button").find((b) => b.querySelector('img[src="https://cdn.example/p1.jpg"]'))!);
    expect(screen.getByText("Photos (1/24)")).toBeInTheDocument();
    const file = new File(["x"], "a.jpg", { type: "image/jpeg" });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    expect(upload).toHaveBeenCalledWith("org-1", "co-1", file);
    expect(await screen.findByText("Photos (2/24)")).toBeInTheDocument();
  });

  it("built-in sections can be hidden but not deleted; clicking a block in the preview selects it", async () => {
    renderPage();
    fireEvent.click(screen.getByText("Google reviews"));
    expect(screen.getByText(/We build this section from your business details/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Show on the page" }));
    expect(screen.getByRole("button", { name: "Publish changes" })).toBeEnabled();

    // A message from some other window is ignored; from the preview it selects.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const frame = (await screen.findByTitle("Page preview")) as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { evd: 1, type: "select", id: "s-faqs" }, source: window }));
    });
    expect(screen.queryByText(/We build this section/)).toBeNull();
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { evd: 1, type: "select", id: "s-faqs" }, source: frame.contentWindow }));
    });
    expect(screen.getByRole("heading", { name: "Questions" })).toBeInTheDocument();
  });

  it("members and pages that don't exist yet get a way back to Settings", () => {
    siteView = { ...view(), canManage: false };
    const { unmount } = renderPage();
    expect(screen.getByText(/Only owners and admins/)).toBeInTheDocument();
    unmount();
    siteView = { ...view(), site: null };
    renderPage();
    expect(screen.getByText(/doesn't have a page yet/)).toBeInTheDocument();
  });
});

describe("pages and menu", () => {
  it("add a page, rename it, give it blocks, add it to the menu, and save everything", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add page/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Blank page/ }));
    // The new page opens with its settings.
    const title = screen.getByDisplayValue("New page");
    fireEvent.change(title, { target: { value: "About us" } });
    fireEvent.change(screen.getByDisplayValue("new-page"), { target: { value: "about us" } });
    expect(screen.getByText("https://pages.example/northshore/about-us")).toBeInTheDocument();
    // Its preview is asked for by page id.
    await waitFor(() => expect(preview.mock.calls.at(-1)?.[3]).toMatch(/^p-/));
    // Built-in sections only live on the home page.
    expect(screen.queryByText("Services and prices")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Call to action/ }));

    fireEvent.click(screen.getByRole("button", { name: /^Menu$/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Show a menu at the top" }));
    expect(screen.getByDisplayValue("Home")).toBeInTheDocument();
    expect(screen.getByDisplayValue("About us")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const body = save.mock.calls[0][0];
    expect(body.blocks).toEqual(sections);
    expect(body.customPages).toHaveLength(1);
    expect(body.customPages[0]).toMatchObject({ title: "About us", path: "about-us", showQuote: true });
    expect(body.customPages[0].blocks.map((b: SiteBlock) => b.type)).toEqual(["text", "cta"]);
    expect(body.menu.map((m: { kind: string }) => m.kind)).toEqual(["home", "page"]);
  });

  it("deleting a page asks, then drops it and its menu link; back on the home page", async () => {
    siteView = view(sections, {
      customPages: [{ id: "p-about", path: "about", title: "About", description: "", showQuote: true, hidden: false, blocks: [], livePath: "about" }] as never,
      menu: [{ id: "m-home", label: "Home", kind: "home" }, { id: "m-about", label: "About", kind: "page", pageId: "p-about" }] as never,
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^About$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delete page/ }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete page" }));
    expect(screen.getByRole("heading", { name: "Home page" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].customPages).toEqual([]);
    expect(save.mock.calls[0][0].menu).toEqual([{ id: "m-home", label: "Home", kind: "home" }]);
  });
});

describe("the phone layout", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  });

  it("one column: the block list with arrows, or the page; tapping a block opens its editor in a sheet", async () => {
    renderPage();
    expect(screen.getByRole("tab", { name: "Blocks" })).toHaveAttribute("aria-selected", "true");
    // Arrows move blocks (no drag needed); the first can't go up.
    expect(screen.getByRole("button", { name: "Move Services and prices up" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move Services and prices down" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect((save.mock.calls[0][0].blocks as SiteBlock[]).map((b) => b.id).slice(0, 2)).toEqual(["s-steps", "s-services"]);

    fireEvent.click(screen.getByText("Google reviews"));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/We build this section from your business details/)).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(await screen.findByTitle("Page preview")).toBeInTheDocument();
    expect(screen.queryByText("Google reviews")).toBeNull();
  });

  it("add a block from the bottom sheet, edit it, and add a page from the page picker", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    const picker = await screen.findByRole("dialog", { name: "Add a block" });
    fireEvent.click(within(picker).getByRole("button", { name: /Call to action/ }));
    const editor = await screen.findByRole("dialog", { name: "Edit block" });
    fireEvent.change(within(editor).getByDisplayValue("Ready to get started?"), { target: { value: "Book now" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Book now")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Page" }), { target: { value: "__add" } });
    fireEvent.click(await screen.findByRole("button", { name: /Blank page/ }));
    const settings = await screen.findByRole("dialog", { name: "Page settings" });
    expect(within(settings).getByDisplayValue("New page")).toBeInTheDocument();
  });
});

describe("editing text on the page", () => {
  const where = { pageId: null, faqs: [{ question: "Q?", answer: "A." }], steps: [{ title: "One", text: "1" }, { title: "Two", text: "2" }] };
  const base = { blocks: [...sections, { id: "b-intro", type: "text", hidden: false, tone: "plain", heading: "Hi", body: "x" } as SiteBlock], customPages: [], menu: null, edits: {} as SiteEditsDraft };

  it("maps every target to the draft, trims and caps, and refuses what can't stand", () => {
    expect(applyTextEdit(base, "headline", "  Snow  gone  ", where)!.edits.headline).toBe("Snow gone");
    expect(applyTextEdit(base, "headline", "   ", where)!.edits.headline).toBeNull(); // back to ours
    expect(applyTextEdit(base, "titles.services", "Our services", where)!.edits.titles).toEqual({ services: "Our services" });
    expect(applyTextEdit(base, "serviceBlurbs.plow", "Fast", where)!.edits.serviceBlurbs).toEqual({ plow: "Fast" });
    // The first change to a question copies the list the page shows, then changes one line.
    expect(applyTextEdit(base, "faqs.0.answer", "Yes, always.", where)!.edits.faqs).toEqual([{ question: "Q?", answer: "Yes, always." }]);
    expect(applyTextEdit(base, "faqs.0.answer", "", where)).toBeNull();
    expect(applyTextEdit(base, "faqs.5.answer", "x", where)).toBeNull();
    expect(applyTextEdit(base, "steps.1.title", "Pay", where)!.edits.steps![1]).toEqual({ title: "Pay", text: "2" });
    const body = applyTextEdit(base, "block.b-intro.body", "Line one\nLine two\n\n\n\nNext", where)!;
    expect((body.blocks[6] as { body: string }).body).toBe("Line one\nLine two\n\nNext");
    expect((applyTextEdit(base, "block.b-intro.heading", "x".repeat(500), where)!.blocks[6] as { heading: string }).heading).toHaveLength(120);
    expect(applyTextEdit(base, "block.s-services.heading", "x", where)).toBeNull();
    expect(applyTextEdit(base, "block.b-intro.html", "<script>", where)).toBeNull();
    expect(applyTextEdit(base, "nonsense", "x", where)).toBeNull();
  });

  it("the preview script makes marked text editable and reports it back", () => {
    const html = withPreviewScript("<html><body></body></html>");
    expect(html).toContain('contentEditable="plaintext-only"');
    expect(html).toContain('type:"text",target:el.getAttribute("data-edit")');
  });

  it("typing on the page changes the draft without redrawing, then saves with the edits", async () => {
    renderPage();
    const frame = (await screen.findByTitle("Page preview")) as HTMLIFrameElement;
    const calls = preview.mock.calls.length;
    const msg = async (data: Record<string, unknown>) =>
      act(async () => {
        window.dispatchEvent(new MessageEvent("message", { data: { evd: 1, ...data }, source: frame.contentWindow }));
      });
    await msg({ type: "textstart" });
    await msg({ type: "text", target: "headline", value: "Snow gone by 7am" });
    await msg({ type: "text", target: "titles.faqs", value: "Good to know" });
    await msg({ type: "textdone" });
    await new Promise((r) => setTimeout(r, 450));
    expect(preview.mock.calls.length).toBe(calls); // the page already shows what they typed
    expect(screen.getByRole("button", { name: "Publish changes" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].edits).toEqual({ headline: "Snow gone by 7am", titles: { faqs: "Good to know" } });
  });
});

describe("sizing and layout", () => {
  it("the panel sets width, spacing, columns and background, and dragging on the page sets the height", async () => {
    siteView = view([...sections, { id: "b-gal", type: "gallery", hidden: false, tone: "plain", heading: "Work", images: [{ url: "https://cdn.example/p1.jpg", alt: "" }] } as SiteBlock]);
    renderPage();
    fireEvent.click(screen.getByText("Work"));
    fireEvent.click(screen.getByRole("button", { name: "Wide" }));
    fireEvent.click(screen.getByRole("button", { name: "4" }));
    fireEvent.change(screen.getByRole("slider", { name: "Space above and below" }), { target: { value: "32" } });
    fireEvent.click(screen.getByRole("button", { name: "Background #0f172a" }));
    // Text colour appears once there's a background.
    fireEvent.click(screen.getByRole("button", { name: "Light" }));

    const frame = (await screen.findByTitle("Page preview")) as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { evd: 1, type: "layout", id: "b-gal", patch: { minHeight: 520, width: "full" } }, source: frame.contentWindow }));
    });

    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const gal = (save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.id === "b-gal")!;
    expect(gal.layout).toEqual({ width: "full", columns: 4, space: 32, bgColor: "#0f172a", ink: "light", minHeight: 520 });
  });

  it("built-in sections get the layout panel too, and Normal width or a 0 height go back to the default", async () => {
    siteView = view(sections.map((b) => (b.id === "s-faqs" ? ({ ...b, layout: { width: "wide", minHeight: 400 } } as SiteBlock) : b)));
    renderPage();
    fireEvent.click(screen.getByText("Questions"));
    fireEvent.click(screen.getByRole("button", { name: "Normal" }));
    const frame = (await screen.findByTitle("Page preview")) as HTMLIFrameElement;
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { evd: 1, type: "layout", id: "s-faqs", patch: { minHeight: 0 } }, source: frame.contentWindow }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect((save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.id === "s-faqs")!.layout).toBeUndefined();
  });
});

describe("fonts and site style", () => {
  it("the Style panel changes the look, colours, fonts, sizes, buttons and corners, and saves them", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Style$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Classic/ }));
    fireEvent.click(screen.getByRole("button", { name: "Main colour #0f766e" }));
    fireEvent.click(screen.getByRole("button", { name: "Fonts: Playfair Display + Inter" }));
    fireEvent.change(screen.getByRole("slider", { name: "Heading size" }), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "All capitals" }));
    fireEvent.click(screen.getByRole("button", { name: "Pill" }));
    fireEvent.change(screen.getByRole("slider", { name: "Corners on cards and photos" }), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Page background #faf7f2" }));
    await waitFor(() => expect(preview.mock.calls.at(-1)?.[2]).toMatchObject({ theme: "classic", design: { fonts: "playfair" } }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({
      theme: "classic",
      color: "#0f766e",
      design: { fonts: "playfair", headingScale: 120, headingCase: "upper", buttons: "pill", radius: 20, background: "#faf7f2" },
    });
  });
});

describe("effects", () => {
  it("a block's animation and shadows, and the site's default animation, are saved", async () => {
    siteView = view([...sections, { id: "b-gal", type: "gallery", hidden: false, tone: "plain", heading: "Work", images: [{ url: "https://cdn.example/p1.jpg", alt: "" }] } as SiteBlock]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Style$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Fade in" }));
    fireEvent.click(screen.getByText("Work"));
    expect(screen.getByRole("button", { name: "Site default (Fade in)" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Rise up" }));
    fireEvent.click(screen.getByRole("button", { name: "Strong" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Zoom photos under the pointer" }));
    expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const body = save.mock.calls[0][0];
    expect(body.design).toEqual({ animate: "fade" });
    expect((body.blocks as SiteBlock[]).find((b) => b.id === "b-gal")!.layout).toEqual({ animate: "rise", shadow: "strong", hoverZoom: true });
  });
});

describe("new blocks and polish", () => {
  const where = { pageId: null, faqs: [], steps: [] };
  const mq = { id: "tick", type: "marquee", hidden: false, tone: "brand", heading: "", items: [{ text: "Free" }, { text: "Insured" }], speed: "normal", reverse: false, size: "large", separator: "dot" } as unknown as SiteBlock;
  const acc = { id: "faqx", type: "accordion", hidden: false, tone: "plain", heading: "FAQ", items: [{ title: "Q1", body: "A1" }], openFirst: false } as unknown as SiteBlock;
  const base = { blocks: [mq, acc], customPages: [], menu: null, edits: {} as SiteEditsDraft };

  it("edits ticker words and accordion titles and bodies on the page", () => {
    const a = applyTextEdit(base, "block.tick.items.1.text", "  Fully   insured ", where)!;
    expect((a.blocks[0] as unknown as { items: Array<{ text: string }> }).items[1].text).toBe("Fully insured");
    expect(applyTextEdit(base, "block.tick.items.0.text", "  ", where)).toBeNull();
    const b = applyTextEdit(base, "block.faqx.items.0.body", "Line one\n\nLine two", where)!;
    expect((b.blocks[1] as unknown as { items: Array<{ body: string }> }).items[0].body).toBe("Line one\n\nLine two");
    expect(applyTextEdit(base, "block.faqx.items.0.quote", "x", where)).toBeNull();
  });

  it("says what a new ticker or accordion still needs, and starts both ready", () => {
    expect(blockProblem({ ...mq, items: [{ text: " " }] } as SiteBlock)).toBe("Add some words to scroll.");
    expect(blockProblem({ ...acc, items: [] } as unknown as SiteBlock)).toBe("Add an item with a title.");
    expect(blockProblem(mq)).toBeNull();
    expect(blockProblem(acc)).toBeNull();
  });

  it("turns highlights back into == markers when editing starts on the page", async () => {
    const { PREVIEW_SCRIPT } = await import("@/lib/site-builder");
    expect(PREVIEW_SCRIPT).toContain('querySelectorAll("mark.hl")');
    expect(PREVIEW_SCRIPT).toContain('replaceWith("=="+ms[i].textContent+"==")');
  });
});

describe("top of page", () => {
  it("edits the line above the headline on the page", () => {
    const base = { blocks: [] as SiteBlock[], customPages: [], menu: null, edits: {} as SiteEditsDraft, parts: null };
    const where = { pageId: null, faqs: [], steps: [] };
    expect(applyTextEdit(base, "hero.kicker", "  Since   2009 ", where)!.parts).toEqual({ hero: { kicker: "Since 2009" } });
    expect(applyTextEdit({ ...base, parts: { hero: { kicker: "x", hideCall: true } } }, "hero.kicker", "  ", where)!.parts).toEqual({ hero: { hideCall: true } });
  });
});

describe("header and footer text on the page", () => {
  const where = { pageId: null, faqs: [], steps: [] };
  const base = { blocks: [] as SiteBlock[], customPages: [], menu: null, edits: {} as SiteEditsDraft, parts: { header: { announcement: { text: "Old", href: "#quote" } } } as SiteParts };
  it("edits the footer text and the announcement, refusing an empty announcement", () => {
    expect(applyTextEdit(base, "footer.text", "Family run\n\nInsured", where)!.parts!.footer).toEqual({ text: "Family run\n\nInsured" });
    expect(applyTextEdit(base, "header.announcement.text", " New  deal ", where)!.parts!.header).toEqual({ announcement: { text: "New deal", href: "#quote" } });
    expect(applyTextEdit(base, "header.announcement.text", "  ", where)).toBeNull();
  });
});

describe("more blocks in the builder", () => {
  it("says what each new block still needs and edits their list fields on the page", () => {
    const ba = { id: "bfa", type: "beforeafter", hidden: false, tone: "plain", heading: "", before: { url: "https://x/b.jpg", alt: "" }, after: null, caption: "" } as unknown as SiteBlock;
    expect(blockProblem(ba)).toBe("Add both photos.");
    expect(blockProblem({ id: "mpx", type: "map", hidden: false, tone: "plain", heading: "", address: " ", height: 380 } as unknown as SiteBlock)).toBe("Type an address or place.");
    expect(blockProblem({ id: "spc", type: "spacer", hidden: false, tone: "plain", height: 40, line: false } as unknown as SiteBlock)).toBeNull();
    const sts = { id: "sts", type: "stats", hidden: false, tone: "plain", heading: "", items: [{ value: "15", label: "Years" }], count: true } as unknown as SiteBlock;
    const next = applyTextEdit({ blocks: [sts], customPages: [], menu: null, edits: {} as SiteEditsDraft }, "block.sts.items.0.value", " 20+ ", { pageId: null, faqs: [], steps: [] })!;
    expect((next.blocks[0] as unknown as { items: Array<{ value: string }> }).items[0].value).toBe("20+");
  });
});

describe("editing comfort", () => {
  it("pastes a copied block below the selected one with a new id, and refuses anything else", async () => {
    const { pasteBlock } = await import("@/lib/site-builder");
    const text = { id: "b-aaaaaa", type: "text", hidden: true, tone: "plain", heading: "Hi", body: "x" } as unknown as SiteBlock;
    const r = pasteBlock([...sections.slice(0, 2), text], text, "s-services")!;
    expect(r.blocks.map((b) => b.type)).toEqual(["section", "text", "section", "text"]);
    expect(r.id).not.toBe("b-aaaaaa");
    expect(r.blocks[1]).toMatchObject({ id: r.id, heading: "Hi", hidden: false });
    expect(pasteBlock(sections, { type: "section", section: "faqs" }, null)).toBeNull();
    expect(pasteBlock(sections, "nope", null)).toBeNull();
  });

  it("forwards builder shortcuts from the page, but not while typing on it", async () => {
    const { PREVIEW_SCRIPT } = await import("@/lib/site-builder");
    expect(PREVIEW_SCRIPT).toContain('document.addEventListener("keydown",function(e){if(editing)return;');
    expect(PREVIEW_SCRIPT).toContain('send({type:"key",key:k,meta:m,shift:e.shiftKey,alt:e.altKey})');
    expect(PREVIEW_SCRIPT).toContain("[data-block].hide-computer{display:block!important;opacity:.4}");
  });

  it("offers back unsaved changes this browser kept, and shows the shortcuts with ?", async () => {
    const kept = { blocks: [{ id: "b-kept01", type: "text", hidden: false, tone: "plain", heading: "Kept", body: "x" }, ...sections] };
    localStorage.setItem("evd:site-builder:draft:org-1:co-1", JSON.stringify({ at: Date.now() - 60_000, draft: kept }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Bring them back" }));
    expect(await screen.findByText("Kept")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "?" });
    expect(await screen.findByText("Keyboard shortcuts")).toBeInTheDocument();
    localStorage.clear();
  });

  it("deletes the selected block with Delete and brings it back with ⌘Z", async () => {
    siteView = view([...sections, { id: "b-note01", type: "text", hidden: false, tone: "plain", heading: "Note", body: "x" } as unknown as SiteBlock]);
    renderPage();
    fireEvent.click(screen.getByText("Note"));
    fireEvent.keyDown(window, { key: "Delete" });
    await waitFor(() => expect(screen.queryByText("Note")).not.toBeInTheDocument());
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(await screen.findByText("Note")).toBeInTheDocument();
  });
});

describe("AI writing help", () => {
  it("rewrites a block's heading from the panel, and drafts a whole block from a sentence", async () => {
    siteView = view([...sections, { id: "b-note01", type: "text", hidden: false, tone: "plain", heading: "Our team", body: "We plow." } as unknown as SiteBlock]);
    aiText.mockReset().mockResolvedValue("Meet ==the crew==");
    aiBlock.mockReset().mockResolvedValue({ type: "features", hidden: false, tone: "plain", heading: "Why choose us", items: [{ icon: "clock", title: "On time", text: "We show up." }] });
    renderPage();
    fireEvent.click(screen.getByText("Our team"));
    fireEvent.click(screen.getAllByRole("button", { name: "Write with AI" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Shorter" }));
    await waitFor(() => expect(aiText).toHaveBeenCalledWith("org-1", "co-1", { action: "shorter", kind: "heading", text: "Our team", prompt: undefined }));
    expect(await screen.findByDisplayValue("Meet ==the crew==")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Write a block with AI/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Features" }));
    fireEvent.change(screen.getByPlaceholderText(/Why homeowners choose us/), { target: { value: "why us" } });
    fireEvent.click(screen.getByRole("button", { name: /Write it/ }));
    await waitFor(() => expect(aiBlock).toHaveBeenCalledWith("org-1", "co-1", { type: "features", prompt: "why us" }));
    expect(await screen.findByDisplayValue("Why choose us")).toBeInTheDocument();
  });
});

describe("templates", () => {
  it("adds a ready-made page filled in from the site, and a ready-made block", async () => {
    siteView = view(sections, { about: "Family run since 2009.", services: [{ key: "plow", label: "Plowing", blurb: "Driveways cleared.", generated: "", edited: false }, { key: "salt", label: "Salting", blurb: "Walkways salted.", generated: "", edited: false }] as never });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add page/ }));
    const dialog = await screen.findByRole("dialog", { name: "Add a page" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Contact/ }));
    expect(screen.getByDisplayValue("Contact")).toBeInTheDocument();
    // On the new page, a ready-made block.
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("tab", { name: "Ready-made" }));
    expect(screen.getByRole("button", { name: /How it works/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Scrolling services/ }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const page = save.mock.calls[0][0].customPages[0];
    expect(page).toMatchObject({ title: "Contact", path: "contact", showQuote: false });
    expect(page.blocks.map((b: SiteBlock) => b.type)).toEqual(["contact", "form", "marquee"]);
    const form = page.blocks[1] as { fields: Array<{ type: string; options?: string[] }> };
    expect(form.fields.find((f) => f.type === "select")?.options).toEqual(["Plowing", "Salting"]);
    expect(page.blocks[2].items).toEqual([{ text: "Plowing" }, { text: "Salting" }]);
  });

  it("a ready-made style sets the look, colour and design in one click", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Style/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Style: Upscale" }));
    expect(screen.getByRole("button", { name: "Style: Upscale" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ theme: "classic", color: "#1f3a2e", design: { fonts: "fraunces", buttons: "square" } });
  });
});

describe("galleries and photos", () => {
  it("sets a gallery's style, a caption and a crop point, and saves them", async () => {
    const gallery = { id: "b-gal001", type: "gallery", hidden: false, tone: "plain", heading: "Our work", images: [{ url: "https://cdn.example/p1.jpg", alt: "Driveway" }], style: "grid", lightbox: true, autoplay: false } as unknown as SiteBlock;
    siteView = view([...sections, gallery]);
    renderPage();
    fireEvent.click(screen.getByText("Our work"));
    fireEvent.change(await screen.findByLabelText("Caption"), { target: { value: "After the storm" } });
    fireEvent.click(screen.getByRole("button", { name: /Crop/ }));
    const picker = screen.getByRole("slider", { name: "Part of the photo to keep in view" });
    fireEvent.keyDown(picker, { key: "ArrowLeft" });
    fireEvent.keyDown(picker, { key: "ArrowDown", shiftKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Slideshow" }));
    fireEvent.click(screen.getByRole("switch", { name: "Move on by itself" }));
    fireEvent.click(screen.getByRole("switch", { name: "Open photos big when clicked" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const saved = (save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.id === "b-gal001");
    expect(saved).toMatchObject({ style: "slideshow", autoplay: true, lightbox: false, images: [{ url: "https://cdn.example/p1.jpg", alt: "Driveway", caption: "After the storm", focus: { x: 45, y: 60 } }] });
  });
});

describe("pop-up and floating button", () => {
  it("adds a pop-up and a floating button and saves them with the site", async () => {
    siteView = view(sections, { hasPhone: true } as never);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Pop-up/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Add a pop-up/ }));
    fireEvent.change(screen.getByDisplayValue("Booking up fast"), { target: { value: "Spring spots are filling" } });
    fireEvent.click(screen.getByRole("button", { name: "Part way down the page" }));
    fireEvent.click(screen.getByRole("button", { name: "Once per visit" }));
    fireEvent.click(screen.getByRole("button", { name: /Show it in the preview/ }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: /Floating button/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Add a floating button/ }));
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    fireEvent.click(screen.getByRole("button", { name: "Bottom left" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const parts = save.mock.calls[0][0].parts;
    expect(parts.popup).toMatchObject({ heading: "Spring spots are filling", trigger: "scroll", scroll: 50, repeat: "visit", button: { label: "Get a quote", href: "#quote" } });
    expect(parts.popup.delay).toBeUndefined();
    expect(parts.float).toEqual({ kind: "text", side: "left" });
  });
});

describe("tracking", () => {
  it("pulls the ids out of pasted snippets and saves them", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Tracking/ }));
    const ga = await screen.findByLabelText("Google Analytics 4");
    fireEvent.paste(ga, { clipboardData: { getData: () => `<script async src="https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF"></script>` } });
    expect(ga).toHaveValue("G-AB12CD34EF");
    const pixel = screen.getByLabelText("Meta Pixel (Facebook and Instagram ads)");
    fireEvent.change(pixel, { target: { value: "not a pixel" } });
    fireEvent.blur(pixel);
    expect(screen.getByText(/doesn't look like a Meta Pixel/)).toBeInTheDocument();
    fireEvent.change(pixel, { target: { value: "1234567890123456" } });
    fireEvent.blur(pixel);
    fireEvent.click(screen.getByRole("switch", { name: "Ask visitors first" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].parts.tracking).toEqual({ ga4: "G-AB12CD34EF", metaPixel: "1234567890123456", consent: true });
  });
});

describe("posts", () => {
  it("writes a post with the AI's draft, formats it, publishes it and saves it; the preview follows the post", async () => {
    aiPost.mockResolvedValueOnce({ title: "Getting your lawn ready for spring", excerpt: "What to do first.", body: "## Rake\n\nRake early." });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Posts/ }));
    fireEvent.click(await screen.findByRole("button", { name: /New post/ }));
    const topic = await screen.findByPlaceholderText(/lawn ready for spring/);
    fireEvent.change(topic, { target: { value: "spring lawn prep" } });
    fireEvent.click(screen.getByRole("button", { name: /Write it/ }));
    await waitFor(() => expect(aiPost).toHaveBeenCalledWith("org-1", "co-1", "spring lawn prep"));
    expect(await screen.findByDisplayValue("Getting your lawn ready for spring")).toBeInTheDocument();
    expect(screen.getByLabelText("Address")).toHaveValue("getting-your-lawn-ready-for-spring");
    // Bold from the toolbar, on the end of the text.
    const text = screen.getByLabelText("Text") as HTMLTextAreaElement;
    text.setSelectionRange(text.value.length - 6, text.value.length - 1);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(text.value).toBe("## Rake\n\nRake **early**.");
    fireEvent.click(screen.getByRole("switch", { name: "Published" }));
    // The preview is drawing this post.
    await waitFor(() => expect(preview.mock.calls.at(-1)?.[4]).toEqual({ post: expect.stringMatching(/^p-/) }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const [saved] = save.mock.calls[0][0].posts;
    expect(saved).toMatchObject({ title: "Getting your lawn ready for spring", slug: "getting-your-lawn-ready-for-spring", excerpt: "What to do first.", body: "## Rake\n\nRake **early**." });
    expect(saved.draft).toBeUndefined();
  });
});

describe("redirects", () => {
  it("adds pasted redirects, turns on the not-found page (the preview shows it), and saves both", async () => {
    siteView = view(sections, { linkTargets: [{ path: "", label: "Home page" }, { path: "snow-plowing", label: "Snow plowing" }] } as never);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /^Redirects/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Paste a list" }));
    fireEvent.change(screen.getByLabelText(/One per line/), { target: { value: "https://old.ca/About-Us.html /\n/services/plow /snow-plowing\nnonsense" } });
    fireEvent.click(screen.getByRole("button", { name: "Add them" }));
    expect(screen.getByLabelText("Redirect 1: old address")).toHaveValue("/about-us.html");
    expect(screen.getByLabelText("Redirect 2: goes to")).toHaveValue("snow-plowing");
    expect(screen.getByText(/didn't work and are left above: 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Show our own page-not-found page" }));
    await waitFor(() => expect(preview.mock.calls.at(-1)?.[4]).toEqual({ notFound: true }));
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const body = save.mock.calls[0][0];
    expect(body.redirects.map((r: { from: string; to: string }) => [r.from, r.to])).toEqual([
      ["/about-us.html", ""],
      ["/services/plow", "snow-plowing"],
    ]);
    expect(body.notFound).toEqual({ heading: "We can't find that page", text: "It may have moved or never existed. Here's where to go instead." });
  });
});

describe("checkup", () => {
  it("lists what to fix and takes you there", async () => {
    const empty = { id: "b-empty1", type: "text", hidden: false, tone: "plain", heading: "", body: "" } as unknown as SiteBlock;
    siteView = view([...sections, empty]);
    renderPage();
    const button = screen.getByRole("button", { name: /^Checkup: 1 to fix/ });
    fireEvent.click(button);
    expect(await screen.findByText(/Nothing shows yet: add a heading or some text/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /Go there/ })[0]);
    // The block's own panel is open.
    expect(await screen.findByText(/Add a heading or some text. It won.t show until then/)).toBeInTheDocument();
  });
});

describe("price calculator", () => {
  it("adds a calculator, changes its questions and prices, and saves it", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Price calculator Visitors pick options/ }));
    expect(screen.getByText(/With the starting answers:/)).toHaveTextContent("$900 – $1,100");
    fireEvent.change(screen.getAllByLabelText("Question")[0], { target: { value: "Boat length" } });
    fireEvent.change(screen.getAllByLabelText("Price for each")[0], { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText("Price for choice 2"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("switch", { name: "Choices multiply the price" }));
    expect(screen.getByLabelText("Price for choice 2")).toHaveValue(1);
    fireEvent.click(screen.getByRole("button", { name: /^Extra$/ }));
    expect(screen.getByText("Questions (4/8)")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Minimum charge"), { target: { value: "300" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Show the price as" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("switch", { name: "Visitors can send it to you" }));
    expect(screen.queryByText("Thank-you message")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const calc = (save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.type === "calculator") as unknown as { items: Array<Record<string, unknown>>; minimum: number; range: number; send: boolean };
    expect(calc).toMatchObject({ minimum: 300, range: 0, send: false });
    expect(calc.items.map((it) => it.kind)).toEqual(["number", "choice", "extra", "extra"]);
    expect(calc.items[0]).toMatchObject({ label: "Boat length", price: 20 });
    expect(calc.items[1]).toMatchObject({ times: true, options: [{ label: "Standard", price: 1 }, { label: "Premium", price: 1 }] });
  });
});

describe("countdown", () => {
  it("adds a countdown, sets when it ends and what happens then, and saves it", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Countdown A clock ticking down/ }));
    expect(screen.getByText(/That's in \d+ (days|hours)\./)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2099-12-24T09:30" } });
    fireEvent.click(screen.getByRole("switch", { name: "Show seconds" }));
    fireEvent.click(screen.getByRole("button", { name: "Show a message" }));
    fireEvent.change(screen.getByPlaceholderText("This offer has ended."), { target: { value: "See you next year" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const cd = (save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.type === "countdown");
    expect(cd).toMatchObject({ ends: new Date("2099-12-24T09:30").toISOString(), seconds: false, after: "message", afterText: "See you next year" });
  });
});

describe("your uploads", () => {
  const S = "https://proj.supabase.co/storage/v1/object/public/site-images/org-1/co-1/";
  const up = (n: number, onSite = false) => ({ url: `${S}block-${n}.jpg`, path: `org-1/co-1/block-${n}.jpg`, createdAt: null, bytes: 120_000, onSite });

  it("reuses an earlier upload from a block's photo picker", async () => {
    listUploads.mockReset().mockResolvedValue([up(1), up(2)]);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Add block/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Photo gallery/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Your uploads" })[0]);
    const picks = await screen.findAllByRole("button", { name: "Use this upload" });
    expect(listUploads).toHaveBeenCalledTimes(1);
    fireEvent.click(picks[1]);
    expect(screen.getByText("Photos (1/24)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const gallery = (save.mock.calls[0][0].blocks as SiteBlock[]).find((b) => b.type === "gallery") as unknown as { images: Array<{ url: string }> };
    expect(gallery.images[0].url).toBe(`${S}block-2.jpg`);
  });

  it("lists uploads by where they're used and deletes the unused ones after asking", async () => {
    const gallery = { id: "b-gal001", type: "gallery", hidden: false, tone: "plain", heading: "Our work", images: [{ url: `${S}block-2.jpg`, alt: "" }], style: "grid", lightbox: true, autoplay: false } as unknown as SiteBlock;
    siteView = view([...sections, gallery]);
    listUploads.mockReset().mockResolvedValue([up(1, true), up(2), up(3), up(4)]);
    removeUploads.mockReset().mockResolvedValue({ deleted: ["org-1/co-1/block-3.jpg", "org-1/co-1/block-4.jpg"], kept: [] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Your uploads/ }));
    expect(await screen.findByText("4 images, 2 not used")).toBeInTheDocument();
    expect(screen.getByText("On your site")).toBeInTheDocument();
    expect(screen.getByText("In your changes")).toBeInTheDocument();
    // Only the unused ones can be picked.
    expect(screen.getAllByRole("checkbox", { name: /Pick for deleting/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Pick all not used" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 images" }));
    expect(screen.getByText(/This can.t be undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(removeUploads).toHaveBeenCalledWith("org-1", "co-1", ["org-1/co-1/block-3.jpg", "org-1/co-1/block-4.jpg"]));
    expect(await screen.findByText("2 images, 0 not used")).toBeInTheDocument();
  });
});
