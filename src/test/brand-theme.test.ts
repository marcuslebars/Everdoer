import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRIMARY,
  INK,
  brandTheme,
  contrastRatio,
  mix,
  normalizeHex,
  parseDocumentStyle,
  readableOnWhite,
  textOn,
} from "@/lib/brand-theme";

/**
 * A brand colour can be navy or it can be cyan. Everything a customer has to READ —
 * the name on the band, the amount to pay, the label on the pay button — must be
 * readable either way, on the page, in the PDF and in the email. These tests hold
 * that as a property of the theme rather than of any one template.
 */

const NAVY = "#0C1117";
const CYAN = "#00FFFF";
/** Brand-coloured text on white: the WCAG AA floor for body text. */
const ON_WHITE = 4.5;
/**
 * Text on a brand-coloured fill is white or near-black, whichever reads better. For a
 * mid-tone fill (a medium red, a mid grey) neither reaches 4.5:1; the better of the two
 * never drops below about 4.2:1, which is as good as any two-colour choice can do.
 */
const ON_FILL = 4;
/** The amount in the panel is large, bold type. */
const LARGE = 3;

/** Every pairing in a theme that carries text a customer reads. */
function textPairs(input: Parameters<typeof brandTheme>[0]): Array<[string, string, string, number]> {
  const t = brandTheme(input);
  return [
    ["text on the band", t.onBand, t.band, ON_FILL],
    ["brand ink on white", t.ink, "#ffffff", ON_WHITE],
    ["button label on white", t.onAction, t.action, ON_FILL],
    ["text on the panel", t.onPanel, t.panel, ON_FILL],
    ["amount on the panel", t.panelAccent, t.panel, LARGE],
    ["button label in the panel", t.onPanelAction, t.panelAction, ON_FILL],
    ["outline button in the panel", t.panelInk, t.panel, ON_FILL],
  ];
}

describe("colour maths", () => {
  it("measures contrast the WCAG way", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBe(1);
    // Order doesn't matter.
    expect(contrastRatio(NAVY, CYAN)).toBe(contrastRatio(CYAN, NAVY));
  });

  it("treats a colour it can't read as no contrast, never as a crash", () => {
    expect(contrastRatio("teal", "#ffffff")).toBe(1);
    expect(contrastRatio(null, undefined)).toBe(1);
  });

  it("puts white on dark fills and near-black on light ones", () => {
    expect(textOn(NAVY)).toBe("#ffffff");
    expect(textOn("#DE3C37")).toBe("#ffffff");
    expect(textOn(CYAN)).toBe(INK);
    expect(textOn("#FFE600")).toBe(INK);
  });

  it("keeps a brand colour as text only where it can be read on white", () => {
    expect(readableOnWhite(NAVY)).toBe(NAVY);
    expect(readableOnWhite(CYAN)).toBe(INK);
  });

  it("keeps the brand's colour as written, and expands shorthand", () => {
    expect(normalizeHex("#DE3C37")).toBe("#DE3C37");
    expect(normalizeHex(" #0cf ")).toBe("#00ccff");
    expect(normalizeHex("javascript:alert(1)")).toBeNull();
    expect(normalizeHex("")).toBeNull();
  });

  it("blends two colours into a solid one", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  });
});

describe("document style", () => {
  it("is classic unless a brand explicitly chose bold", () => {
    expect(parseDocumentStyle("bold")).toBe("bold");
    for (const junk of [undefined, null, "", "BOLD", "dark", 1, {}]) expect(parseDocumentStyle(junk)).toBe("classic");
  });
});

describe("classic theme", () => {
  it("is a white document ruled in the brand colour", () => {
    const t = brandTheme({ primaryColor: "#0b5cab" });
    expect(t.style).toBe("classic");
    expect(t.band).toBe("#ffffff");
    expect(t.rule).toBe("#0b5cab");
    expect(t.action).toBe("#0b5cab");
    expect(t.onAction).toBe("#ffffff");
    expect(t.ink).toBe("#0b5cab");
    expect(t.panelBorder).not.toBeNull();
  });

  it("is neutral, never platform-coloured, when the brand has set nothing", () => {
    const t = brandTheme({});
    expect(t.primary).toBe(DEFAULT_PRIMARY);
    expect(t.rule).toBe(DEFAULT_PRIMARY);
    expect(brandTheme({ primaryColor: "not a colour", accentColor: "#12" }).primary).toBe(DEFAULT_PRIMARY);
  });

  it("stays readable when the brand colour is light", () => {
    const t = brandTheme({ primaryColor: CYAN });
    // The button keeps the brand colour and flips its label; text on white falls back to ink.
    expect(t.action).toBe(CYAN);
    expect(t.onAction).toBe(INK);
    expect(t.ink).toBe(INK);
  });
});

describe("bold theme", () => {
  const a1 = brandTheme({ primaryColor: NAVY, accentColor: CYAN, style: "bold" });

  it("puts the logo on a band of the brand colour and highlights with the accent", () => {
    expect(a1.style).toBe("bold");
    expect(a1.band).toBe(NAVY);
    expect(a1.onBand).toBe("#ffffff");
    expect(a1.rule).toBe(CYAN);
    expect(a1.panel).toBe(NAVY);
    expect(a1.panelBorder).toBeNull();
    expect(a1.panelAccent).toBe(CYAN);
    expect(a1.panelAction).toBe(CYAN);
    expect(a1.onPanelAction).toBe(INK);
    // On white, the brand colour itself is the readable one.
    expect(a1.ink).toBe(NAVY);
    expect(a1.action).toBe(NAVY);
    expect(a1.onAction).toBe("#ffffff");
  });

  it("drops an accent that can't be told from the band", () => {
    const t = brandTheme({ primaryColor: NAVY, accentColor: "#101820", style: "bold" });
    expect(t.panelAccent).toBe("#ffffff");
    expect(t.panelAction).toBe("#ffffff");
    expect(t.onPanelAction).toBe(INK);
    expect(t.rule).not.toBe("#101820");
  });

  it("works without an accent", () => {
    const t = brandTheme({ primaryColor: "#DE3C37", style: "bold" });
    expect(t.band).toBe("#DE3C37");
    expect(t.panelAction).toBe("#ffffff");
    expect(t.onPanelAction).toBe(INK);
  });

  it("works on a light band too", () => {
    const t = brandTheme({ primaryColor: "#FFE600", accentColor: "#111111", style: "bold" });
    expect(t.onBand).toBe(INK);
    expect(t.panelAction).toBe("#111111");
    expect(t.onPanelAction).toBe("#ffffff");
  });
});

describe("everything a customer reads is readable, whatever the brand picked", () => {
  const colours = [null, NAVY, CYAN, "#DE3C37", "#0b5cab", "#FFE600", "#ffffff", "#000000", "#7A7A7A", "#16a34a"];
  const styles = ["classic", "bold"] as const;

  for (const style of styles) {
    it(`${style}: every text pairing meets its contrast floor`, () => {
      for (const primaryColor of colours) {
        for (const accentColor of colours) {
          for (const [what, fg, bg, floor] of textPairs({ primaryColor, accentColor, style })) {
            const ratio = contrastRatio(fg, bg);
            expect(ratio, `${style} ${primaryColor}/${accentColor}: ${what} (${fg} on ${bg})`).toBeGreaterThanOrEqual(floor);
          }
        }
      }
    });
  }
});
