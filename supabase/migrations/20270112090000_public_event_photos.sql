-- Photos on the public event page (/events/<id>, signed out).
--
-- One new read function, get_public_event_photos(id): the event page photos of a public event that its organiser
-- ticked "Show in public gallery" (event_media.in_gallery, off by default), in the order members see them.
--   * Only a published public event (is_public_event: public audience, not a meeting, not deleted, not a series
--     template); cancelled events, drafts, members-only events and unknown ids give an empty list.
--   * Only event_media images. Media-only photos and albums (media_photos, members only) are never read.
--   * Only the paths of the 640 and 1280 px copies, for the server to sign (5 minutes). The original's path is never
--     returned, and a photo without copies is left out.
--   * An occurrence of a series shows its series' photos (held by the media holder event), as for members.
--   * `cover`: the photo the page already shows on top (public_event_image_path).
-- Additive: no table, policy, existing function or data changes. Like get_public_event, anon may execute it.

CREATE FUNCTION public.get_public_event_photos(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'w640', (public.event_media_variant_paths(m.storage_path))[1],
      'w1280', (public.event_media_variant_paths(m.storage_path))[2],
      'width', m.width, 'height', m.height,
      'cover', m.storage_path IS NOT DISTINCT FROM public.public_event_image_path(e)
    ) ORDER BY m.position, m.id), '[]'::jsonb)
  FROM public.events e
  LEFT JOIN public.event_series s ON s.id = e.series_id
  JOIN public.event_media m ON m.event_id = coalesce(s.media_event_id, e.id)
  WHERE e.id = p_id AND e.status = 'published' AND public.is_public_event(e)
    AND m.kind = 'image' AND m.in_gallery AND m.has_variants
$$;

REVOKE ALL ON FUNCTION public.get_public_event_photos(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_event_photos(uuid) TO anon, authenticated;
