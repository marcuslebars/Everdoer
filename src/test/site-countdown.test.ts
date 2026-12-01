import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import {
  cleanZone,
  parseSiteBlocks,
  type SiteBlock,
} from "@/server/services/dfy/site-blocks";
import {
  buildSiteFacts,
  defaultSitePagesSettings,
  factsUsed,
  parseSiteSections,
  SITE_CONTENT_VERSION,
  templateSiteCopy,
  type SiteContent,
} from "@/server/services/dfy/site-content";
import { renderSitePage } from "@/server/services/dfy/site-render";
import {
  COUNTDOWN_SCRIPT,
  countdownWhen,
  usesCountdown,
} from "@/server/services/dfy/site-render-blocks";
import { blockProblem } from "@/lib/site-builder";
import { blockTemplate } from "@/lib/site-blocks";
import { siteCheckup } from "@/lib/site-checkup";

/** The countdown block (docs/site-builder.md → "Countdown"). */

const NOW = Date.parse("2026-12-01T15:00:00.000Z"); // 10 a.m. in Toronto
const ENDS = "2026-12-12T22:00:00.000Z"; // Saturday, December 12, 5 p.m. in Toronto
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

const deal = (extra: Record<string, unknown> = {}) => ({
  id: "deal",
  type: "countdown",
  tone: "brand",
  heading: "Shrink wrap early-bird",
  text: "Book before the deadline and save 10%.",
  ends: ENDS,
  zone: "America/Toronto",
  seconds: true,
  button: { label: "Book now", href: "#quote" },
  after: "hide",
  afterText: "",
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("parsing", () => {
  it("keeps a real end time and time zone, and drops a countdown without one", () => {
    const [b] = parseSiteBlocks([
      deal({
        ends: "2026-12-12T17:00:00-05:00",
        zone: "Mars/Olympus",
        after: "explode",
        afterText: "x".repeat(500),
      }),
    ])!;
    expect(b).toMatchObject({
      type: "countdown",
      ends: ENDS,
      zone: "America/Toronto",
      after: "hide",
      seconds: true,
      button: { label: "Book now", href: "#quote" },
    });
    expect(b.type === "countdown" && b.afterText.length).toBe(200);
    expect(cleanZone("America/Vancouver")).toBe("America/Vancouver");
    expect(cleanZone("../../etc")).toBe("America/Toronto");
    for (const ends of [
      "",
      "soon",
      "1970-01-01T00:00:00Z",
      "2999-01-01T00:00:00Z",
      12,
    ]) {
      expect(
        parseSiteBlocks([deal({ ends })])!.filter(
          (x) => x.type === "countdown",
        ),
      ).toHaveLength(0);
    }
    // The editor's new block counts down a week to 5 p.m.
    const t = blockTemplate("countdown", "n1") as { ends: string };
    expect(Date.parse(t.ends)).toBeGreaterThan(NOW + 6 * 86_400_000);
    expect(parseSiteBlocks([t])![0].type).toBe("countdown");
  });

  it("checks it has an end, and the checkup flags one that's over", () => {
    const [b] = parseSiteBlocks([deal()])!;
    expect(blockProblem(b)).toBeNull();
    expect(blockProblem({ ...b, ends: "" } as SiteBlock)).toBe(
      "Pick when it ends.",
    );
    const input = {
      blocks: [b],
      customPages: [],
      menu: null,
      parts: null,
      posts: [],
      redirects: [],
      targets: [""],
      hasLogo: true,
      hasPhotos: true,
      hasQuote: true,
    };
    expect(
      siteCheckup({ ...input, now: NOW }).filter((i) =>
        i.id.startsWith("ended:"),
      ),
    ).toEqual([]);
    const over = siteCheckup({ ...input, now: Date.parse(ENDS) + 1 }).find(
      (i) => i.id === "ended:deal",
    );
    expect(over).toMatchObject({
      level: "fix",
      message: expect.stringContaining("visitors don't see it"),
      where: { kind: "block", id: "deal" },
    });
  });
});

describe("the page", () => {
  it("draws the clock hidden until its script runs, the end in words in the owner's time zone, and the button", () => {
    const html = renderSitePage(content([deal()]), opts);
    expect(usesCountdown(html)).toBe(true);
    expect(countdownWhen(ENDS, "America/Toronto")).toMatch(
      /^Saturday, December 12 at 5:00\sp\.m\.$/,
    );
    expect(html).toContain(
      '<div class="cd" data-cd="2026-12-12T22:00:00.000Z" data-after="hide" aria-hidden="true" hidden>',
    );
    expect(html).toContain(
      '<span class="cd-n" data-u="s">--</span><span class="cd-l"><span class="cd-lf">Seconds</span><span class="cd-ls">Sec</span></span>',
    );
    expect(html).toMatch(
      /<p class="cd-when">Ends Saturday, December 12 at 5:00\sp\.m\.<\/p>/,
    );
    expect(html).toContain('href="#quote">Book now</a>');
    expect(html).toContain(
      '<script>(function(){var els=document.querySelectorAll("[data-cd]")',
    );
    expect(
      renderSitePage(content([deal({ seconds: false })]), opts),
    ).not.toContain('data-u="s"');
  });

  it("after the end it's gone, or shows its message; the builder still shows it, marked", () => {
    vi.setSystemTime(Date.parse(ENDS) + 60_000);
    const gone = renderSitePage(content([deal()]), opts);
    expect(gone).not.toContain('id="b-deal"');
    expect(usesCountdown(gone)).toBe(false);
    const msg = renderSitePage(
      content([
        deal({
          after: "message",
          afterText: "Booked solid, see you next fall!",
        }),
      ]),
      opts,
    );
    expect(msg).toContain(
      '<p class="cd-after">Booked solid, see you next fall!</p>',
    );
    expect(msg).toContain('<p class="cd-when" hidden>');
    expect(msg).not.toContain('class="cd" data-cd');
    const editor = renderSitePage(content([deal()]), {
      ...opts,
      editor: true,
      preview: true,
    });
    expect(editor).toContain('id="b-deal"');
    expect(editor).toContain(
      "This countdown has ended, so it's off your site.",
    );
  });
});

describe("the page script", () => {
  function mount(extra: Record<string, unknown> = {}) {
    const html = renderSitePage(content([deal(extra)]), opts);
    const start = html.indexOf(
      '<section class="section flow blk blk--countdown',
    );
    document.body.innerHTML = html.slice(
      start,
      html.indexOf("</section>", start) + "</section>".length,
    );
    new Function(COUNTDOWN_SCRIPT)();
  }
  const digits = () =>
    [...document.querySelectorAll(".cd-n")].map((e) => e.textContent).join(":");

  it("shows and ticks the time left", () => {
    mount();
    expect((document.querySelector(".cd") as HTMLElement).hidden).toBe(false);
    // 11 days 7 hours to go.
    expect(digits()).toBe("11:07:00:00");
    vi.advanceTimersByTime(61_000);
    expect(digits()).toBe("11:06:58:59");
  });

  it("at zero takes the block away, or swaps in the message", () => {
    vi.setSystemTime(Date.parse(ENDS) - 2_000);
    mount();
    const section = document.querySelector("section") as HTMLElement;
    expect(section.style.display).toBe("");
    vi.advanceTimersByTime(3_000);
    expect(section.style.display).toBe("none");
    document.body.innerHTML = "";
    vi.setSystemTime(Date.parse(ENDS) - 2_000);
    mount({ after: "message", afterText: "Over!" });
    vi.advanceTimersByTime(3_000);
    expect((document.querySelector(".cd") as HTMLElement).hidden).toBe(true);
    expect((document.querySelector(".cd-after") as HTMLElement).hidden).toBe(
      false,
    );
    expect((document.querySelector(".cd-when") as HTMLElement).hidden).toBe(
      true,
    );
  });
});
