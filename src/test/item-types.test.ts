import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import {
  ITEM_TYPES,
  ITEM_TYPE_LABEL,
  calendarLegendTypes,
  eventItemType,
  meetingItemType,
} from "@/lib/item-types";

describe("item type resolution", () => {
  const event = { category: "dialogue", audience: "public" };

  it("public and members-only events", () => {
    expect(eventItemType(event)).toBe("public-event");
    expect(eventItemType({ ...event, audience: "members" })).toBe("members-event");
  });

  it("public-page rows use members_only instead of audience", () => {
    expect(eventItemType({ category: "dinner" })).toBe("public-event");
    expect(eventItemType({ category: "dinner", members_only: true })).toBe("members-event");
  });

  it("meetings' calendar entries: Meeting, or Core team when the meeting is Core team only", () => {
    expect(eventItemType({ category: "meeting", audience: "members" })).toBe("meeting");
    expect(eventItemType({ category: "meeting", meeting_core_only: true })).toBe(
      "core-team-meeting",
    );
    expect(meetingItemType(false)).toBe("meeting");
    expect(meetingItemType(true)).toBe("core-team-meeting");
  });

  it("education events are Training, whatever their audience", () => {
    expect(eventItemType({ category: "education", audience: "public" })).toBe("training");
    expect(eventItemType({ category: "education", audience: "members" })).toBe("training");
  });

  it("past-event records come before Training and the audience", () => {
    expect(eventItemType({ ...event, past_record: true })).toBe("past-record");
    expect(eventItemType({ category: "education", past_record: true })).toBe("past-record");
  });

  it("the Calendar key: followers see only the public types", () => {
    expect(calendarLegendTypes(true)).toEqual(["public-event", "training", "past-record"]);
    expect(calendarLegendTypes(false)).not.toContain("task");
    expect(calendarLegendTypes(false)).toHaveLength(6);
  });

  it("every type has a label in both languages", () => {
    const get = (dict: unknown, key: string) =>
      key.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], dict);
    for (const type of ITEM_TYPES) {
      expect(typeof get(en, ITEM_TYPE_LABEL[type]), `${type} en`).toBe("string");
      expect(typeof get(tr, ITEM_TYPE_LABEL[type]), `${type} tr`).toBe("string");
    }
  });
});

// WCAG contrast of the --type-* tokens in styles.css, light (:root) and dark (.dark).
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
function token(source: string, name: string): Rgb {
  const m = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(source);
  if (!m) throw new Error(`token --${name} not found`);
  return oklch(Number(m[1]), Number(m[2]), Number(m[3]));
}
const light = block(":root");
const dark = block(".dark");
// Dark surfaces and text: the app has no dark theme tokens yet, so the landing page's dark palette stands in.
const surfaces = {
  light: {
    card: token(light, "card"),
    page: token(light, "background"),
    text: { foreground: token(light, "foreground"), muted: token(light, "muted-foreground") },
  },
  dark: {
    card: oklch(0.263, 0.0167, 259.78),
    page: oklch(0.2207, 0.0132, 258.37),
    text: { foreground: oklch(0.9551, 0, 0), muted: oklch(0.7872, 0.0157, 260.73) },
  },
};
const PALETTES = ["event", "meeting", "core", "training", "past", "task"];

describe("item type colours (WCAG)", () => {
  for (const mode of ["light", "dark"] as const) {
    const source = mode === "light" ? light : dark;
    const s = surfaces[mode];
    for (const p of PALETTES) {
      it(`${mode} ${p}: text >= 4.5:1 on tint and pill, stripe/icon >= 3:1`, () => {
        const accent = token(source, `type-${p}`);
        const tint = token(source, `type-${p}-tint`);
        const pill = token(source, `type-${p}-pill`);
        const fg = token(source, `type-${p}-fg`);
        for (const [bgName, bg] of [
          ["tint", tint],
          ["pill", pill],
        ] as const) {
          for (const [name, text] of Object.entries({ ...s.text, chip: fg }))
            expect(contrast(text, bg), `${name} on ${bgName}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(accent, bg), `stripe on ${bgName}`).toBeGreaterThanOrEqual(3);
        }
        expect(contrast(fg, s.card), "chip text on card").toBeGreaterThanOrEqual(4.5);
        expect(contrast(accent, s.card), "stripe on card").toBeGreaterThanOrEqual(3);
        expect(contrast(accent, s.page), "stripe on page").toBeGreaterThanOrEqual(3);
      });
    }
  }

  it("light tints keep the brand primary (links, hover titles) at 4.5:1", () => {
    for (const p of PALETTES)
      expect(
        contrast(token(light, "primary"), token(light, `type-${p}-tint`)),
        p,
      ).toBeGreaterThanOrEqual(4.5);
  });
});
