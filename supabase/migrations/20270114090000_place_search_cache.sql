-- Venue and address search in the event form: results of the place search provider (Photon, OpenStreetMap data),
-- cached so the same search is not sent again (the provider's fair-use policy). Server code only (service role):
-- RLS on, no policies, no access for anon or authenticated. Purely additive: nothing existing changes.
-- key = provider + normalised query + bias (the branch), results = the parsed suggestions (at most 5).

CREATE TABLE public.place_search_cache (
  key text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 300),
  results jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.place_search_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_search_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.place_search_cache TO service_role;
CREATE POLICY place_search_cache_service ON public.place_search_cache FOR ALL TO service_role USING (true) WITH CHECK (true);
