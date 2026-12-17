import { describe, expect, it } from "vitest";
import { buildCopiesImage } from "@/lib/image-variants";

describe("buildCopiesImage", () => {
  const links = { w640: "https://s.test/a.w640.webp", w1280: "https://s.test/a.w1280.webp" };
  it("offers the two copies with their real widths, never an original", () => {
    expect(buildCopiesImage({ ...links, width: 1500, height: 2000 })).toEqual({
      width: 1500,
      height: 2000,
      src: links.w1280,
      small: links.w640,
      srcSet: `${links.w640} 480w, ${links.w1280} 960w`,
    });
  });
  it("lists a small photo once, and works without a size", () => {
    expect(buildCopiesImage({ ...links, width: 400, height: 300 }).srcSet).toBe(
      `${links.w1280} 400w`,
    );
    expect(buildCopiesImage({ ...links, width: null, height: null }).srcSet).toBe(
      `${links.w640} 640w, ${links.w1280} 1280w`,
    );
  });
});
