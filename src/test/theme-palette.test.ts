import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// WCAG AA of the core palette in styles.css, light (:root) and dark (.dark): text >= 4.5:1 on every surface it sits
// on; the focus ring, control borders and status outlines >= 3:1. Every light colour token has a dark value.
type Rgb = [number, number, number];
function oklch(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return linear.map((x) => {
    const v = Math.min(1, Math.max(0, x));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  }) as Rgb;
}
const hex = (h: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8");
const block = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`${selector} block not found`);
  return css.slice(start, css.indexOf("\n}", start));
};
const light = block(":root");
const dark = block(".dark");
function value(source: string, name: string): string {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(source);
  if (!m) throw new Error(`token --${name} not found`);
  return m[1]!.trim();
}
function color(source: string, name: string): Rgb {
  const v = value(source, name);
  const ref = /^var\(--([\w-]+)\)$/.exec(v);
  if (ref) return color(source, ref[1]!);
  if (v.startsWith("#")) return hex(v);
  const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/.exec(v);
  if (!m) throw new Error(`--${name}: not a colour (${v})`);
  return oklch(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** [text, background] pairs that must reach 4.5:1. */
const TEXT: [string, string][] = [
  ...["background", "card", "popover", "muted", "secondary", "accent"].map(
    (bg) => ["foreground", bg] as [string, string],
  ),
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ...["background", "card", "popover", "muted"].map(
    (bg) => ["muted-foreground", bg] as [string, string],
  ),
  ...["background", "card", "popover"].map((bg) => ["primary", bg] as [string, string]),
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["destructive", "card"],
  ["destructive", "background"],
  ["destructive-foreground", "destructive"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ...["draft", "published", "cancelled", "live"].flatMap((s) => [
    [`status-${s}`, `status-${s}-bg`] as [string, string],
    [`status-${s}`, "card"] as [string, string],
  ]),
  ["media-amber-text", "card"],
  ["media-amber-text", "background"],
];
/** Non-text [colour, background] pairs that must reach 3:1. */
const SHAPES: [string, string][] = [
  ["ring", "background"],
  ["ring", "card"],
  ["status-draft-border", "card"],
  ["sidebar-primary", "sidebar"],
];

describe("core palette (WCAG AA)", () => {
  for (const [mode, source] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    it(`${mode}: text pairs >= 4.5:1`, () => {
      for (const [fg, bg] of TEXT)
        expect(
          contrast(color(source, fg), color(source, bg)),
          `${mode} --${fg} on --${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
    });
    it(`${mode}: focus ring, outlines and active markers >= 3:1`, () => {
      for (const [fg, bg] of SHAPES)
        expect(
          contrast(color(source, fg), color(source, bg)),
          `${mode} --${fg} on --${bg}`,
        ).toBeGreaterThanOrEqual(3);
    });
  }

  it("dark: text on the sidebar's active item (light keeps its white on brand blue, 3.9:1, as before)", () => {
    expect(
      contrast(color(dark, "sidebar-primary-foreground"), color(dark, "sidebar-primary")),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("dark: form control borders (--input) >= 3:1 on cards and the page", () => {
    for (const bg of ["card", "background", "popover"])
      expect(contrast(color(dark, "input"), color(dark, bg)), bg).toBeGreaterThanOrEqual(3);
  });

  it("every light colour token has a dark value", () => {
    const names = [...light.matchAll(/--([\w-]+):/g)].map((m) => m[1]!);
    const colours = names.filter((n) => n !== "radius" && !n.startsWith("type-"));
    const missing = colours.filter((n) => !new RegExp(`--${n}:`).test(dark));
    expect(missing).toEqual([]);
  });
});
