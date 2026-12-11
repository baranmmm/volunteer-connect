import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

const London = "Europe/London";
const todayLondon = () => new Intl.DateTimeFormat("en-CA", { timeZone: London }).format(new Date());

/**
 * The other events a series-wide edit of `eventId` writes to: the series' template (new occurrences copy it) and its
 * upcoming occurrences ("following": from this one on). Empty for an event outside a series. Reads run as the caller,
 * so RLS limits them to events the caller may see; each write RPC checks permissions again.
 */
export async function seriesTargets(
  db: SupabaseClient<Database>,
  eventId: string,
  scope: "following" | "all",
): Promise<string[]> {
  const fail = (error: { message: string } | null) => {
    if (error) throw new Error(error.message);
  };
  const self = await db
    .from("events")
    .select("id, series_id, start_at, start_date")
    .eq("id", eventId)
    .maybeSingle();
  fail(self.error);
  if (!self.data?.series_id) return [];
  const series = await db
    .from("event_series")
    .select("media_event_id")
    .eq("id", self.data.series_id)
    .maybeSingle();
  fail(series.error);
  const occurrences = await db
    .from("events")
    .select("id, start_at, start_date")
    .eq("series_id", self.data.series_id)
    .eq("series_template", false)
    .is("deleted_at", null)
    .neq("id", eventId);
  fail(occurrences.error);
  const startKey = (e: { start_at: string | null; start_date: string | null }) =>
    e.start_at ?? e.start_date ?? "";
  const from = startKey(self.data);
  const now = new Date().toISOString(),
    today = todayLondon();
  return [
    ...(series.data?.media_event_id ? [series.data.media_event_id] : []),
    ...(occurrences.data ?? [])
      .filter((e) => (e.start_at ? e.start_at > now : (e.start_date ?? "") > today))
      .filter((e) => scope === "all" || startKey(e) >= from)
      .map((e) => e.id),
  ];
}
