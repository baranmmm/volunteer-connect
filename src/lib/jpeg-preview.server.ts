// Server only: WebP event covers as JPEG for link previews (LinkedIn and others do not promise to read WebP). The
// covers stay WebP in storage and on the pages; the picture is converted when a preview is fetched, with the
// libwebp / MozJPEG WebAssembly builds of jSquash (about 0.1 s for a 1280 px cover).
import type { PreviewFile } from "@/lib/image-variants";

const MAX_SIDE = 1280;
const QUALITY = 80;

type Pixels = { data: Uint8ClampedArray; width: number; height: number };
type Codecs = {
  decode: (bytes: ArrayBuffer) => Promise<Pixels>;
  encode: (image: ImageData, options: { quality: number }) => Promise<ArrayBuffer>;
};

let codecs: Promise<Codecs> | null = null;

async function loadCodecs(): Promise<Codecs> {
  // The decoder returns an ImageData, which the server does not have.
  const scope = globalThis as unknown as { ImageData?: unknown };
  scope.ImageData ??= class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
  const [webp, jpeg, modules] = await Promise.all([
    import("@jsquash/webp/decode.js"),
    import("@jsquash/jpeg/encode.js"),
    wasmModules(),
  ]);
  await Promise.all([webp.init(modules[0]), jpeg.init(modules[1])]);
  return { decode: webp.default, encode: jpeg.default } as Codecs;
}

/** The worker may only use WebAssembly that is part of the build; the dev server (Node) reads it from the packages. */
async function wasmModules(): Promise<[WebAssembly.Module, WebAssembly.Module]> {
  if (import.meta.env.DEV) {
    const [{ readFile }, { createRequire }] = await Promise.all([
      import("node:fs/promises"),
      import("node:module"),
    ]);
    const find = createRequire(`${process.cwd()}/package.json`);
    const compile = async (name: string) =>
      WebAssembly.compile(new Uint8Array(await readFile(find.resolve(name))));
    return Promise.all([
      compile("@jsquash/webp/codec/dec/webp_dec.wasm"),
      compile("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm"),
    ]);
  }
  const [webp, jpeg] = await Promise.all([
    import("@jsquash/webp/codec/dec/webp_dec.wasm?module"),
    import("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?module"),
  ]);
  return [webp.default, jpeg.default];
}

/** Scaled so the long side is at most `side` (each new pixel is the average of the ones it covers), on white. */
export function fitPixels(image: Pixels, side: number): Pixels {
  const ratio = Math.min(1, side / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * ratio)),
    height = Math.max(1, Math.round(image.height * ratio));
  const from = image.data,
    to = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * image.height) / height),
      y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * image.width) / width),
        x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      let r = 0,
        g = 0,
        b = 0;
      for (let sy = y0; sy < y1; sy++)
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * image.width + sx) * 4,
            alpha = from[i + 3]! / 255,
            white = 255 * (1 - alpha);
          r += from[i]! * alpha + white;
          g += from[i + 1]! * alpha + white;
          b += from[i + 2]! * alpha + white;
        }
      const n = (y1 - y0) * (x1 - x0),
        o = (y * width + x) * 4;
      to[o] = r / n;
      to[o + 1] = g / n;
      to[o + 2] = b / n;
      to[o + 3] = 255;
    }
  }
  return { data: to, width, height };
}

/** A WebP image as JPEG (long side at most 1280 px). */
export async function webpToJpeg(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  codecs ??= loadCodecs();
  // A failed load is tried again on the next request.
  codecs.catch(() => (codecs = null));
  const { decode, encode } = await codecs;
  const image = fitPixels(await decode(bytes), MAX_SIDE);
  return encode(image as unknown as ImageData, { quality: QUALITY });
}

/** The last few converted covers: the networks ask for the same picture several times in a row. */
const recent = new Map<string, ArrayBuffer>();
const KEEP = 8;

/**
 * A cover for link previews: JPEG and PNG as they are, WebP converted. If the conversion fails the WebP is served
 * (`fallback`), so a preview is never worse than without it. `key` names this exact picture.
 */
export async function previewJpeg(
  key: string,
  cover: PreviewFile,
): Promise<PreviewFile & { fallback: boolean }> {
  if (cover.type !== "image/webp") return { ...cover, fallback: false };
  try {
    const bytes = recent.get(key) ?? (await webpToJpeg(await cover.body.arrayBuffer()));
    recent.delete(key);
    recent.set(key, bytes);
    if (recent.size > KEEP) recent.delete(recent.keys().next().value!);
    return {
      body: new Blob([bytes], { type: "image/jpeg" }),
      type: "image/jpeg",
      fallback: false,
    };
  } catch (e) {
    console.error("Cover could not be converted to JPEG; the WebP is served.", e);
    return { ...cover, fallback: true };
  }
}
