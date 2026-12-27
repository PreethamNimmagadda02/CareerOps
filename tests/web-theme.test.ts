import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The colour tokens in web/app/globals.css promise that every text colour reads at 4.5:1 or
 * better on every surface. This holds them to it, in both themes, so a token can't be retuned
 * into text that is hard to read.
 */
const css = readFileSync(new URL("../web/app/globals.css", import.meta.url), "utf8");

type Rgb = [number, number, number];

/** The first block that opens with `selector`: the theme's own tokens, before any override. */
function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

/** A token's "h s% l%" as red, green and blue, each 0 to 1. */
function colour(theme: string, name: string): Rgb {
  const found = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%`).exec(theme);
  if (!found) throw new Error(`no --${name}`);
  const [h, s, l] = [Number(found[1]), Number(found[2]) / 100, Number(found[3]) / 100];
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [channel(0), channel(8), channel(4)];
}

/** A token that is a plain number, such as an opacity. */
function number(theme: string, name: string): number {
  const found = new RegExp(`--${name}: ([\\d.]+);`).exec(theme);
  if (!found) throw new Error(`no --${name}`);
  return Number(found[1]);
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) =>
    v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  ) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** `top` at `alpha` over `under`. */
function over(top: Rgb, under: Rgb, alpha: number): Rgb {
  return top.map((v, i) => v * alpha + (under[i] as number) * (1 - alpha)) as Rgb;
}

const SURFACES = ["background", "card", "muted", "accent", "popover"] as const;
const STATES = ["ctp-green", "ctp-yellow", "ctp-red", "ctp-blue", "ctp-sky", "ctp-mauve"] as const;

describe.each([
  ["light", ":root {"],
  ["dark", ".dark {"],
])("the %s theme's colours", (_name, selector) => {
  const theme = block(selector);
  const c = (name: string) => colour(theme, name);

  it.each(SURFACES)("reads as text and as secondary text on %s", (surface) => {
    expect(contrast(c("foreground"), c(surface))).toBeGreaterThan(4.5);
    expect(contrast(c("muted-foreground"), c(surface))).toBeGreaterThan(4.5);
  });

  it("reads on a menu with the page showing through it", () => {
    // A menu is see-through by the share its opacity leaves; behind it is a blur of the page,
    // which is never far from the page's own colour.
    const menu = over(c("popover"), c("background"), number(theme, "popover-alpha"));
    expect(contrast(c("foreground"), menu)).toBeGreaterThan(4.5);
    expect(contrast(c("muted-foreground"), menu)).toBeGreaterThan(4.5);
  });

  it("reads on the sliding part of a control", () => {
    // Only full-strength text sits on a segment's marker.
    expect(contrast(c("foreground"), c("thumb"))).toBeGreaterThan(4.5);
  });

  it.each(["primary", "destructive", ...STATES])("reads as %s text", (name) => {
    for (const surface of ["background", "card", "muted"]) {
      expect(contrast(c(name), c(surface)), `${name} on ${surface}`).toBeGreaterThan(4.5);
    }
    // And on its own tint, as a badge or a notice is drawn.
    for (const surface of ["background", "card"]) {
      const tint = over(c(name), c(surface), 0.15);
      expect(contrast(c(name), tint), `${name} on its tint over ${surface}`).toBeGreaterThan(4.5);
    }
  });

  it("reads on a filled button, at rest and while pointed at or pressed", () => {
    for (const fill of ["primary", "destructive"]) {
      const text = c(`${fill}-foreground`);
      expect(contrast(text, c(fill))).toBeGreaterThan(4.5);
      // Pointed at, the fill is at 90% over whatever the button sits on.
      for (const surface of ["background", "card"]) {
        const hover = over(c(fill), c(surface), 0.9);
        expect(contrast(text, hover), `${fill} pointed at, on ${surface}`).toBeGreaterThan(4.5);
      }
      // Pressed, it is the same colour at 90% of its brightness.
      const pressed = c(fill).map((v) => v * 0.9) as Rgb;
      expect(contrast(text, pressed), `${fill} pressed`).toBeGreaterThan(4.5);
    }
  });
});

describe("globals.css", () => {
  it("gives someone who asked for more contrast darker secondary text, not lighter", () => {
    const more = css.slice(css.indexOf("@media (prefers-contrast: more)"));
    const light = colour(block(":root {"), "muted-foreground");
    const dark = colour(block(".dark {"), "muted-foreground");
    expect(luminance(colour(more.slice(more.indexOf(":root {")), "muted-foreground"))).toBeLessThan(
      luminance(light),
    );
    expect(
      luminance(colour(more.slice(more.indexOf(".dark {")), "muted-foreground")),
    ).toBeGreaterThan(luminance(dark));
  });

  it("turns see-through surfaces solid for someone who asked for less transparency", () => {
    const less = css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)"));
    const rules = less.slice(0, less.indexOf("\n}\n"));
    for (const surface of [".glass", ".chrome", ".popover", ".float-bar"]) {
      expect(rules, surface).toContain(surface);
    }
    expect(rules).not.toMatch(/backdrop-filter: (?!none)/);
  });
});
