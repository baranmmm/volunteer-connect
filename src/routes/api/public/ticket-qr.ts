import { createFileRoute } from "@tanstack/react-router";

// The QR code image in confirmation and reminder emails (/api/public/ticket-qr?t=<check-in code>). Email clients do
// not show inline SVG or data: images, so the HTML links here. Only a correctly signed code is drawn (no database
// read): the picture shows nothing the link itself does not already hold.
export const Route = createFileRoute("/api/public/ticket-qr")({
  ssr: false,
  server: {
    handlers: {
      GET: async ({ request }) => {
        const token = new URL(request.url).searchParams.get("t");
        try {
          const { verifyCheckInToken } = await import("@/lib/email/links.server");
          if (!token || !(await verifyCheckInToken(token))) return notFound();
          const { checkInQrGif } = await import("@/lib/check-in-qr");
          return new Response(checkInQrGif(token), {
            headers: {
              "Content-Type": "image/gif",
              "Cache-Control": "private, max-age=604800, immutable",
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
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
