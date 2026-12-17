-- Event venue pin: organisers can fix the map point of an in-person event by dragging the marker in the event form.
-- * set_event_pin(event, lat, lng): managers of the event (can_manage_event), in-person events only, a point inside
--   the UK (the same bounds as events_coordinates_check); both null removes the point. It needs no postcode.
-- * set_event_postcode keeps the point while the postcode stays the same, so a dragged pin survives later saves; a new
--   postcode drops it and the server geocodes the new one (as before).
-- No new columns, no table grants, nothing existing changes. The venue text is already public for in-person events,
-- and public_event_json already returns the venue point (event_map_point), so the public read functions are unchanged.

CREATE FUNCTION public.set_event_pin(p_event uuid, p_lat double precision, p_lng double precision) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _type text;
BEGIN
  PERFORM public.require_privacy_accepted();
  SELECT location_type INTO _type FROM public.events WHERE id = p_event AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.can_manage_event(p_event) THEN RAISE EXCEPTION 'Not allowed'; END IF;
  IF _type <> 'in_person' THEN RAISE EXCEPTION 'Only in-person events have a map pin'; END IF;
  IF (p_lat IS NULL) <> (p_lng IS NULL)
     OR (p_lat IS NOT NULL AND NOT (p_lat BETWEEN 49 AND 61 AND p_lng BETWEEN -9 AND 3)) THEN
    RAISE EXCEPTION 'The pin must be in the UK';
  END IF;
  UPDATE public.events SET latitude = p_lat, longitude = p_lng,
    located_at = CASE WHEN p_lat IS NULL THEN NULL ELSE now() END
  WHERE id = p_event;
END $$;

REVOKE ALL ON FUNCTION public.set_event_pin(uuid, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_event_pin(uuid, double precision, double precision) TO authenticated;
