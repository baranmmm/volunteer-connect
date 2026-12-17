// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { fitPixels, previewJpeg } from "@/lib/jpeg-preview.server";

// A 1 × 1 lossy WebP.
const WEBP = Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64");
const blob = (bytes: Uint8Array, type: string) => new Blob([new Uint8Array(bytes)], { type });

describe("link preview covers", () => {
  it("turns a WebP cover into a JPEG", async () => {
    const served = await previewJpeg("a.webp", {
      body: blob(WEBP, "image/webp"),
      type: "image/webp",
    });
    expect(served).toMatchObject({ type: "image/jpeg", fallback: false });
    const bytes = new Uint8Array(await served.body.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });
  it("serves JPEG and PNG covers as they are", async () => {
    for (const type of ["image/jpeg", "image/png"]) {
      const body = blob(new Uint8Array([1, 2, 3]), type);
      const served = await previewJpeg("b", { body, type });
      expect(served).toEqual({ body, type, fallback: false });
    }
  });
  it("serves the WebP when it cannot be converted", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const body = blob(new Uint8Array([1, 2, 3]), "image/webp");
    const served = await previewJpeg("broken.webp", { body, type: "image/webp" });
    expect(served).toEqual({ body, type: "image/webp", fallback: true });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
  it("scales to the long side, averages pixels and puts transparency on white", () => {
    const px = (...values: number[]) => new Uint8ClampedArray(values);
    const half = fitPixels(
      {
        width: 4,
        height: 2,
        data: px(
          ...Array.from({ length: 8 }, (_, i) =>
            i % 2 ? [100, 0, 0, 255] : [200, 0, 0, 255],
          ).flat(),
        ),
      },
      2,
    );
    expect([half.width, half.height]).toEqual([2, 1]);
    expect([...half.data]).toEqual([150, 0, 0, 255, 150, 0, 0, 255]);
    const same = fitPixels({ width: 1, height: 1, data: px(0, 0, 0, 0) }, 1280);
    expect([...same.data]).toEqual([255, 255, 255, 255]);
  });
});
