import { afterEach, describe, expect, it, vi } from "vitest";

import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import {
  parseSiteBlocks,
  SITE_BLOCK_LIMITS,
  type SiteBlock,
} from "@/server/services/dfy/site-blocks";
import {
  buildSiteFacts,
  defaultSitePagesSettings,
  factsUsed,
  parseSiteSections,
  SITE_CONTENT_VERSION,
  siteBlocks,
  templateSiteCopy,
  type SiteContent,
} from "@/server/services/dfy/site-content";
import { findFormBlock } from "@/server/services/dfy/site-public";
import {
  renderFormFrame,
  renderSitePage,
} from "@/server/services/dfy/site-render";
import {
  BLOCK_FORM_SCRIPT,
  CALC_SCRIPT,
  usesBlockForm,
  usesCalc,
} from "@/server/services/dfy/site-render-blocks";
import { applyTextEdit, blockProblem } from "@/lib/site-builder";
import { blockTemplate } from "@/lib/site-blocks";
import {
  calcEstimate,
  defaultCalcAnswers,
  formatEstimate,
  formatMoney,
  priceTag,
  type CalculatorBlock,
} from "@/lib/site-calc";
import { blockFromDraft, SECTION_PRESETS } from "@/lib/site-templates";

/** The price calculator block (docs/site-builder.md → "Price calculator"). */

const opts = {
  url: "https://pages.crankleads.com/northshore",
  formKey: "evpk_0123456789abcdef0123456789abcdef",
  bookingUrl: null,
  turnstileSiteKey: null,
  creditUrl: null,
};

function content(blocks: unknown[]): SiteContent {
  const facts = buildSiteFacts(snowCompany);
  return {
    version: SITE_CONTENT_VERSION,
    mode: "full",
    facts,
    factsUsed: factsUsed(facts),
    copy: templateSiteCopy(facts, "full"),
    copySource: "template",
    copyNotes: [],
    edits: {},
    settings: {
      showPrices: true,
      stockPhoto: true,
      theme: "auto",
      color: null,
      sections: parseSiteSections(null),
      pages: defaultSitePagesSettings(),
      blocks: parseSiteBlocks(blocks),
      customPages: [],
      menu: null,
    },
    copyNote: null,
    stockPhoto: null,
    generatedAt: "2026-11-29T12:00:00.000Z",
  } as SiteContent;
}

const shrink = (extra: Record<string, unknown> = {}) => ({
  id: "wrap",
  type: "calculator",
  heading: "Shrink wrap price",
  text: "Pick your boat.",
  base: 50,
  minimum: 300,
  items: [
    {
      id: "c1",
      kind: "number",
      label: "Boat length",
      unit: "ft",
      price: 20,
      min: 14,
      max: 60,
      value: 24,
    },
    {
      id: "c2",
      kind: "choice",
      label: "Boat type",
      times: false,
      options: [
        { label: "Bowrider", price: 0 },
        { label: "Cabin cruiser", price: 150 },
      ],
    },
    {
      id: "c3",
      kind: "choice",
      label: "Storage",
      times: true,
      options: [
        { label: "Outdoors", price: 1 },
        { label: "Indoors", price: 1.5 },
      ],
    },
    { id: "c4", kind: "extra", label: "Vents <b>", price: 45 },
  ],
  range: 10,
  note: "Plus HST.",
  showPrices: true,
  send: true,
  submitLabel: "Book my wrap",
  successMessage: "Got it!",
  leadLabel: "Shrink wrap",
  ...extra,
});

function parsed(extra: Record<string, unknown> = {}): CalculatorBlock {
  const b = parseSiteBlocks([shrink(extra)])!.find(
    (x) => x.type === "calculator",
  );
  if (!b || b.type !== "calculator") throw new Error("not parsed");
  return b;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the sums", () => {
  it("adds numbers × price, choices and extras, multiplies, keeps the minimum, and rounds a range to $5", () => {
    const b = parsed();
    // 50 + 24×20 = 530, ×1 outdoors, no extras → 530 ± 10% → 475 – 585 (rounded to $5).
    expect(calcEstimate(b)).toEqual({ total: 530, low: 475, high: 585 });
    // 50 + 30×20 + 150 + 45 = 845, ×1.5 indoors = 1267.5 → 1268.
    expect(calcEstimate(b, { c1: 30, c2: 1, c3: 1, c4: true }).total).toBe(
      1268,
    );
    // Out-of-range numbers are held to the question's limits; a bad option is the first one.
    expect(calcEstimate(b, { c1: 1000, c2: 9 }).total).toBe(50 + 60 * 20);
    expect(calcEstimate(b, { c1: 0 }).total).toBe(Math.max(300, 50 + 14 * 20));
    // The minimum charge wins over a small price.
    expect(calcEstimate({ ...b, base: 0, items: [], range: 0 })).toEqual({
      total: 300,
      low: 300,
      high: 300,
    });
    expect(defaultCalcAnswers(b.items)).toEqual({
      c1: 24,
      c2: 0,
      c3: 0,
      c4: false,
    });
  });

  it("reads money the Canadian way", () => {
    expect(formatMoney(1268)).toBe("$1,268");
    expect(formatEstimate({ total: 530, low: 475, high: 585 })).toBe(
      "$475 – $585",
    );
    expect(formatEstimate({ total: 600, low: 600, high: 600 })).toBe("$600");
    expect(priceTag(45)).toBe("+$45");
    expect(priceTag(-20)).toBe("−$20");
    expect(priceTag(0)).toBe("");
    expect(priceTag(1.5, true)).toBe("×1.5");
    expect(priceTag(1, true)).toBe("");
  });
});

describe("parsing", () => {
  it("cleans questions, gives them ids, and holds prices and numbers to their limits", () => {
    const b = parsed({
      base: -5,
      minimum: "250",
      range: 99,
      items: [
        {
          id: "c1",
          kind: "number",
          label: "Length",
          unit: "feet and more words",
          price: 2.567,
          min: 50,
          max: 10,
          value: 999,
        },
        {
          id: "c1",
          kind: "choice",
          label: "Type",
          times: true,
          options: [
            { label: "A", price: 500 },
            { label: "", price: 2 },
            { label: "B", price: "x" },
          ],
        },
        { id: "!!", kind: "extra", label: "Extra", price: 5 },
        { id: "c9", kind: "slider", label: "Nope" },
        { id: "c8", kind: "choice", label: "Empty", options: [] },
        { id: "c7", kind: "number", label: "" },
      ],
    });
    expect(b).toMatchObject({
      base: 0,
      minimum: 250,
      range: SITE_BLOCK_LIMITS.calcRangeMax,
      send: true,
      showPrices: true,
    });
    expect(b.items.map((it) => [it.id, it.kind])).toEqual([
      ["c1", "number"],
      ["c2", "choice"],
      ["c3", "extra"],
    ]);
    expect(b.items[0]).toMatchObject({
      unit: "feet and more wo",
      price: 2.57,
      min: 50,
      max: 50,
      value: 50,
    });
    expect(b.items[1]).toMatchObject({
      times: true,
      options: [
        { label: "A", price: SITE_BLOCK_LIMITS.calcTimesMax },
        { label: "B", price: 1 },
      ],
    });
    // No questions left: the block can't show.
    expect(
      parseSiteBlocks([
        shrink({ items: [{ kind: "extra", label: "" }] }),
      ])!.filter((x) => x.type === "calculator"),
    ).toHaveLength(0);
    const many = parsed({
      items: Array.from({ length: 20 }, (_, i) => ({
        kind: "extra",
        label: `E${i}`,
        price: 1,
      })),
    });
    expect(many.items).toHaveLength(SITE_BLOCK_LIMITS.calcItems);
    // The editor's new block is a valid one.
    expect(
      parseSiteBlocks([blockTemplate("calculator", "n1")])![0],
    ).toMatchObject({ type: "calculator", send: true });
  });

  it("tells the owner what's missing, and takes text typed on the page", () => {
    const b = parsed();
    expect(blockProblem(b as SiteBlock)).toBeNull();
    expect(
      blockProblem({
        ...b,
        items: [{ id: "c1", kind: "extra", label: " ", price: 1 }],
      } as SiteBlock),
    ).toBe("Add a question with a label.");
    const draft = { blocks: [b], customPages: [], edits: {} } as never;
    const where = { pageId: null, faqs: [], steps: [] };
    const note = applyTextEdit(
      draft,
      "block.wrap.note",
      "Taxes extra",
      where,
    ) as unknown as { blocks: CalculatorBlock[] };
    expect(note.blocks[0].note).toBe("Taxes extra");
    const label = applyTextEdit(
      draft,
      "block.wrap.items.1.label",
      "Kind of boat",
      where,
    ) as unknown as { blocks: CalculatorBlock[] };
    expect(label.blocks[0].items[1].label).toBe("Kind of boat");
    const btn = applyTextEdit(
      draft,
      "block.wrap.submitLabel",
      "Send it",
      where,
    ) as unknown as { blocks: CalculatorBlock[] };
    expect(btn.blocks[0].submitLabel).toBe("Send it");
    expect(
      applyTextEdit(draft, "block.wrap.items.1.label", "", where),
    ).toBeNull();
  });

  it("has a ready-made Instant estimate that uses the services", () => {
    const preset = SECTION_PRESETS.find((p) => p.id === "price-calculator")!;
    const ctx = {
      name: "North Shore",
      about: "",
      services: [
        { label: "Snow plowing", blurb: "" },
        { label: "Salting", blurb: "" },
      ],
      faqs: [],
      steps: [],
      photos: [],
    };
    const block = parseSiteBlocks([
      blockFromDraft(preset.build(ctx), "p1"),
    ])![0] as CalculatorBlock;
    expect(block.type).toBe("calculator");
    expect(block.items[0]).toMatchObject({
      kind: "choice",
      options: [{ label: "Snow plowing" }, { label: "Salting" }],
    });
  });
});

describe("the page", () => {
  it("draws the questions, the price (worked out already) and the send form, escaped", () => {
    const html = renderSitePage(content([shrink()]), {
      ...opts,
      turnstileSiteKey: "0xKEY",
    });
    expect(usesCalc(html)).toBe(true);
    expect(usesBlockForm(html)).toBe(true);
    expect(html).toContain(
      '<div class="calc-box" data-calc="1" data-base="50" data-min="300" data-range="10">',
    );
    expect(html).toContain(
      '<form class="form bform calc-form" data-endpoint="/api/public/forms/evpk_0123456789abcdef0123456789abcdef" data-title="Shrink wrap price" data-lead="Shrink wrap" novalidate>',
    );
    expect(html).toContain(
      '<div class="field bf ci" data-kind="number" data-type="number" data-label="Boat length (ft)" data-price="20"><label for="bc-wrap-c1"><span>Boat length</span> <span class="calc-unit">(ft)</span></label><input id="bc-wrap-c1" name="c_c1" type="number" inputmode="numeric" min="14" max="60" step="1" value="24"></div>',
    );
    expect(html).toContain(
      '<fieldset class="field bf bf-choices ci" data-kind="choice" data-type="radio" data-label="Storage" data-times="1">',
    );
    expect(html).toContain(
      'value="Indoors" data-price="1.5"><span>Indoors</span><span class="calc-tag">×1.5</span>',
    );
    expect(html).toContain(
      'value="Cabin cruiser" data-price="150"><span>Cabin cruiser</span><span class="calc-tag">+$150</span>',
    );
    expect(html).toContain('data-label="Vents &lt;b&gt;"');
    expect(html).toContain(
      '<strong class="calc-total" aria-live="polite" aria-atomic="true">$475 – $585</strong>',
    );
    expect(html).toContain(
      '<input type="hidden" class="calc-est" name="c_estimate" value="$475 – $585">',
    );
    expect(html).toContain('<p class="calc-note">Plus HST.</p>');
    expect(html).toContain(
      '<div class="cf-turnstile" data-sitekey="0xKEY"></div>',
    );
    expect(html).toContain("<script>(function(){function money(n)");
    expect(html.match(/turnstile\/v0\/api\.js/g)).toHaveLength(1);
  });

  it("is just the calculator when it doesn't send, or there's no form key; prices can be hidden; many choices are a dropdown", () => {
    const quiet = renderSitePage(
      content([shrink({ send: false, showPrices: false })]),
      opts,
    );
    expect(quiet).toContain('data-calc="1"');
    expect(quiet).not.toContain('<form class="form bform calc-form"');
    expect(quiet).not.toContain('class="calc-tag"');
    const noKey = renderSitePage(content([shrink()]), {
      ...opts,
      formKey: null,
    });
    expect(noKey).toContain('data-calc="1"');
    expect(noKey).not.toContain('<form class="form bform calc-form"');
    const opts6 = Array.from({ length: 6 }, (_, i) => ({
      label: `Size ${i}`,
      price: i * 10,
    }));
    const many = renderSitePage(
      content([
        shrink({
          items: [{ id: "c1", kind: "choice", label: "Size", options: opts6 }],
        }),
      ]),
      opts,
    );
    expect(many).toContain(
      '<select id="bc-wrap-c1" name="c_c1"><option value="Size 0" data-price="0">Size 0</option><option value="Size 1" data-price="10">Size 1 (+$10)</option>',
    );
  });

  it("is a non-sending preview in the builder, with editable words", () => {
    const html = renderSitePage(content([shrink()]), {
      ...opts,
      preview: true,
      editor: true,
    });
    expect(html).toMatch(
      /<form class="form bform calc-form"[^>]*data-preview="1"/,
    );
    expect(html).toContain('data-edit="block.wrap.items.0.label"');
    expect(html).toContain('data-edit="block.wrap.note"');
    expect(html).toContain('data-edit="block.wrap.submitLabel"');
  });

  it("loads in a frame on the business's own domain when it sends, and the frame is the calculator alone", () => {
    const c = content([shrink(), shrink({ id: "plain", send: false })]);
    const page = renderSitePage(c, {
      ...opts,
      formFrameBase: "https://app.everdoer.com/s/northshore/form-frame",
    });
    expect(page).toContain(
      '<div class="bform-frame calc-frame"><iframe data-bform="https://app.everdoer.com/s/northshore/form-frame/wrap"',
    );
    // One that doesn't send needs no frame.
    expect(page).toContain('id="b-plain"');
    expect(page.match(/data-calc="1"/g)).toHaveLength(1);
    const block = findFormBlock(c, "wrap")!;
    expect(block.type).toBe("calculator");
    expect(findFormBlock(c, "plain")).toBeNull();
    const frame = renderFormFrame(c, opts, block)!;
    expect(frame).toContain("bform-body");
    expect(frame).toContain('class="form bform calc-form"');
    expect(frame).toContain("<script>(function(){function money(n)");
    expect(frame).toContain("parent.postMessage({evdForm:1");
    expect(
      renderFormFrame(
        c,
        opts,
        siteBlocks(c).find((b) => b.id === "plain") as never,
      ),
    ).toBeNull();
  });
});

describe("the page scripts", () => {
  function mount(extra: Record<string, unknown> = {}) {
    const html = renderSitePage(content([shrink(extra)]), opts);
    const start = html.indexOf('<div class="calc-box"');
    const end = html.indexOf("</section>", start);
    document.body.innerHTML = html.slice(start, end);
    new Function(CALC_SCRIPT)();
  }
  const total = () => document.querySelector(".calc-total")!.textContent;
  const set = (sel: string, v: string) => {
    const el = document.querySelector(sel) as HTMLInputElement;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const tick = (sel: string) => {
    const el = document.querySelector(sel) as HTMLInputElement;
    el.checked = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("works out the same price as the server as answers change", () => {
    mount();
    const b = parsed();
    expect(total()).toBe("$475 – $585");
    set("#bc-wrap-c1", "30");
    tick("#bc-wrap-c2-1");
    tick("#bc-wrap-c3-1");
    tick("#bc-wrap-c4");
    expect(total()).toBe(
      formatEstimate(calcEstimate(b, { c1: 30, c2: 1, c3: 1, c4: true })),
    );
    expect(
      (document.querySelector(".calc-est") as HTMLInputElement).value,
    ).toBe(total());
    // Typing past the limits, or clearing the box, uses the limit or the starting value.
    set("#bc-wrap-c1", "500");
    expect(total()).toBe(
      formatEstimate(calcEstimate(b, { c1: 60, c2: 1, c3: 1, c4: true })),
    );
    set("#bc-wrap-c1", "");
    expect(total()).toBe(
      formatEstimate(calcEstimate(b, { c1: 24, c2: 1, c3: 1, c4: true })),
    );
  });

  it("works with dropdowns and one price", () => {
    const options = Array.from({ length: 6 }, (_, i) => ({
      label: `Size ${i}`,
      price: i * 100,
    }));
    mount({
      range: 0,
      minimum: 0,
      base: 0,
      items: [{ id: "c1", kind: "choice", label: "Size", options }],
    });
    expect(total()).toBe("$0");
    const sel = document.querySelector("#bc-wrap-c1") as HTMLSelectElement;
    sel.selectedIndex = 4;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(total()).toBe("$400");
  });

  it("sends the answers and the price as a lead", async () => {
    mount();
    new Function(BLOCK_FORM_SCRIPT)();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const form = document.querySelector("form.bform") as HTMLFormElement;
    const err = form.querySelector(".form-error") as HTMLElement;
    const submit = () =>
      form.dispatchEvent(new Event("submit", { cancelable: true }));
    submit();
    expect(err.textContent).toBe(
      "Please enter a phone number or an email so we can reach you.",
    );
    tick("#bc-wrap-c2-1");
    tick("#bc-wrap-c4");
    (form.querySelector("#bc-wrap-name") as HTMLInputElement).value = "Pat";
    (form.querySelector("#bc-wrap-phone") as HTMLInputElement).value =
      "705-555-0100";
    submit();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(
      String(
        (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body,
      ),
    );
    const price = formatEstimate(calcEstimate(parsed(), { c2: 1, c4: true }));
    expect(body).toMatchObject({
      name: "Pat",
      phone: "705-555-0100",
      service: "Shrink wrap",
      message: `Form: Shrink wrap price\nBoat length (ft): 24\nBoat type: Cabin cruiser\nStorage: Outdoors\nVents <b>: Yes\nEstimate: ${price}`,
    });
    expect(body.smsConsent).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(form.hidden).toBe(true);
    expect((document.querySelector(".form-done") as HTMLElement).hidden).toBe(
      false,
    );
  });
});
