import { createFileRoute } from "@tanstack/react-router";
import type { PreviewFile } from "@/lib/image-variants";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The cover of a public event as a stable URL for link previews (og:image, JSON-LD): signed storage links expire after
// five minutes, which breaks previews that crawlers fetch later. Serves the 1280 px copy (else the original) only after
// get_public_event_image confirms the event is public and not deleted; never reveals the storage path. Cached for a
// day (a changed or removed cover shows up within that time).
// `<id>.jpg` is the address the pages give out: the same cover as a JPEG (jpeg-preview.server.ts), because not every
// network reads WebP. `<id>` alone (previews shared before) still serves the stored format.
export const Route = createFileRoute("/api/public/event-image/$id")({
  ssr: false,
  server: {
    handlers: {
      GET: async ({ params }) => {
        const jpeg = /\.jpg$/i.test(params.id);
        const id = params.id.replace(/\.jpg$/i, "").toLowerCase();
        if (!UUID.test(id)) return notFound();
        try {
          const { publicEventCover } = await import("@/lib/public-events.server");
          const cover = await publicEventCover(id);
          if (!cover) return notFound();
          let served: PreviewFile & { fallback?: boolean } = cover;
          if (jpeg) {
            const { previewJpeg } = await import("@/lib/jpeg-preview.server");
            served = await previewJpeg(cover.path, cover);
          }
          return new Response(served.body, {
            headers: {
              "Content-Type": served.type,
              "Cache-Control": served.fallback
                ? "public, max-age=300"
                : "public, max-age=86400, stale-while-revalidate=604800",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch {
          return new Response("Unavailable", {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }
      },
    },
  },
});

function notFound() {
  return new Response("Not found", {
    status: 404,
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
