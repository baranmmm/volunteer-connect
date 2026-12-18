import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";

/**
 * Saves an in-person event's map postcode (set_event_postcode checks that the caller manages the event and normalises
 * it; "" removes it), then geocodes it on the server (postcodes.io, cached) and stores the coordinates with the service
 * role. `located` is false when the postcode was saved but could not be placed: the map keeps the branch location.
 */
export const saveEventPostcode = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ eventId: z.string().uuid(), postcode: z.string().trim().max(16) }))
  .handler(async ({ data, context }) => {
    const saved = await context.supabase.rpc("set_event_postcode", {
      p_event: data.eventId,
      p_postcode: data.postcode,
    });
    if (saved.error) throw new Error(saved.error.message);
    const postcode = (saved.data as string | null) ?? null;
    if (!postcode) return { postcode: null, located: true };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { locateEvent } = await import("./geocode.server");
    const located = await locateEvent(supabaseAdmin, data.eventId, postcode);
    return { postcode, located };
  });

/**
 * Where a postcode is, for the event form's pin preview (nothing is saved on the event; the shared geocode cache may
 * gain the postcode). Null when it cannot be found.
 */
export const previewPostcode = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ postcode: z.string().trim().max(16) }))
  .handler(async ({ data }) => {
    const { normalisePostcode } = await import("@/lib/branch-map");
    const postcode = normalisePostcode(data.postcode);
    if (!postcode) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { geocodePostcode, supabaseGeocodeCache } = await import("./geocode.server");
    return geocodePostcode(postcode, { cache: supabaseGeocodeCache(supabaseAdmin) });
  });

/** Stores the pin an organiser dragged (set_event_pin checks that they manage the event; UK points only). */
export const saveEventPin = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      eventId: z.string().uuid(),
      latitude: z.number().min(49).max(61),
      longitude: z.number().min(-9).max(3),
    }),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("set_event_pin", {
      p_event: data.eventId,
      p_lat: data.latitude,
      p_lng: data.longitude,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Venue and address suggestions for the event form (Photon through place-search.server.ts: UK only, biased towards
 * the branch, cached). Empty when the provider fails or finds nothing.
 */
export const searchPlaces = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({ query: z.string().trim().min(3).max(120), branchId: z.string().uuid().nullish() }),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const places = await import("./place-search.server");
    let bias: { latitude: number; longitude: number } | null = null;
    if (data.branchId) {
      const { data: b } = await supabaseAdmin
        .from("branches")
        .select("latitude, longitude")
        .eq("id", data.branchId)
        .maybeSingle();
      if (b?.latitude != null && b.longitude != null)
        bias = { latitude: b.latitude, longitude: b.longitude };
    }
    return places.searchPlaces(data.query, bias, {
      cache: places.supabasePlaceCache(supabaseAdmin),
      provider: process.env["PLACES_PROVIDER"]?.trim(),
    });
  });
