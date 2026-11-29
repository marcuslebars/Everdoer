/** The drag-and-drop site builder screen (docs/site-builder.md): helpers, editing, preview, saving. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SiteView } from "@/lib/site-api";
import type { SiteBlock } from "@/lib/site-blocks";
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
  withPreviewScript,
} from "@/lib/site-builder";

const save = vi.fn();
const preview = vi.fn();
const upload = vi.fn();
let siteView: SiteView;

vi.mock("@/components/ui/sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/org-context", () => ({ useOrg: () => ({ organizationId: "org-1", companyId: "co-1" }) }));
vi.mock("@/lib/api-hooks", () => ({ useCompanies: () => ({ data: [{ id: "co-1", name: "Northshore" }], isLoading: false }) }));
vi.mock("@/lib/site-api", () => ({
  useSite: () => ({ data: siteView, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
  useSaveSiteEdits: () => ({ mutateAsync: save, isPending: false }),
  fetchBuilderPreview: (...args: unknown[]) => preview(...args),
  uploadBlockImage: (...args: unknown[]) => upload(...args),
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
    site: { slug: "northshore", status: "published", url: "https://pages.example/northshore", blocks, blocksCustomised: false, ...over } as NonNullable<SiteView["site"]>,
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
  save.mockReset().mockImplementation(async ({ blocks }: { blocks: SiteBlock[] }) => view(blocks));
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
  it("narrow screens are sent to Settings", () => {
    Object.defineProperty(window, "innerWidth", { value: 600, configurable: true, writable: true });
    renderPage();
    expect(screen.getByText(/needs a bigger screen/)).toBeInTheDocument();
  });

  it("lists the blocks between the fixed top and quote form, and previews the draft", async () => {
    renderPage();
    expect(screen.getByText("Services and prices")).toBeInTheDocument();
    expect(screen.getByText(/Quote form \(always last\)/)).toBeInTheDocument();
    await waitFor(() => expect(preview).toHaveBeenCalledWith("org-1", "co-1", sections));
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
    fireEvent.click(screen.getByRole("button", { name: "Use one of your photos" }));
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
