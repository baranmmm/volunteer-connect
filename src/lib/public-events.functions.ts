import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { branchParam } from "@/lib/public-events";

// Signed-out pages (/events, /events/:id): no auth middleware on purpose. Everything goes through the anon-executable
// get_public_* database functions, which return only public fields of public events.
export const getPublicEvents = createServerFn({ method: "POST" })
  .inputValidator(z.object({ branch: branchParam, includeCancelled: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { fetchPublicEvents } = await import("@/lib/public-events.server");
    return fetchPublicEvents({
      branchSlugs: data.branch ?? null,
      months: 12,
      includeCancelled: !!data.includeCancelled,
    });
  });

export const getPublicEvent = createServerFn({ method: "POST" })
  .inputValidator(z.object({ id: z.string().uuid(), photos: z.boolean().optional() }))
  .handler(async ({ data }) => {
    const { fetchPublicEvent, signedPublicImage, signedPublicPhotos } =
      await import("@/lib/public-events.server");
    const event = await fetchPublicEvent(data.id);
    if (!event) return null;
    const [image, photos] = await Promise.all([
      event.has_image ? signedPublicImage(event.id) : null,
      data.photos ? signedPublicPhotos(event.id) : [],
    ]);
    // signedAt: the image links expire 5 minutes later (the page refreshes them before that).
    return {
      event,
      image,
      photos,
      signedAt: Date.now(),
    };
  });

export const getPublicStructure = createServerFn({ method: "POST" }).handler(async () => {
  const { publicStructure } = await import("@/lib/public-events.server");
  return publicStructure();
});
