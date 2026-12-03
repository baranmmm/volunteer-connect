-- Read-only preview for 20261227090000_meeting_place_optional.sql and 20261227090100_contact_messages.sql
-- (production SQL editor, SELECT only). Nothing here writes.
--
-- A. Optional meeting place: no existing row changes. The table rule only gets looser (a meeting may have no location
--    or no link; a link, when given, must still be https), so every current meeting stays valid.
-- B. Contact us: two new, empty tables (contact_messages, contact_message_posts) and new functions. Nothing existing
--    changes except: two notice kinds (contact_message_received → "review", contact_message_reply → "request answered",
--    both emailed at once), 'contact_message' added to the notification and Recycle Bin item types, and the Recycle Bin
--    functions (list_recycle_bin, restore_item, permanent_delete_item) learning the new type.

-- A1. Meetings by place today (every one has a place now; after the migration new ones may not).
SELECT location_type,
       count(*) AS meetings,
       count(*) FILTER (WHERE nullif(btrim(coalesce(location, '')), '') IS NULL AND location_type = 'in_person') AS in_person_without_location,
       count(*) FILTER (WHERE online_url IS NULL AND location_type = 'online') AS online_without_link
FROM public.meetings WHERE deleted_at IS NULL
GROUP BY location_type ORDER BY location_type;

-- A2. Before: the strict rule and the "Location is required" check (expect the old rule text and true).
SELECT pg_get_constraintdef(c.oid) AS meetings_place_before,
       pg_get_functiondef('public.meeting_fields(public.meetings, jsonb)'::regprocedure) LIKE '%Location is required%' AS meeting_fields_requires_location
FROM pg_constraint c WHERE c.conrelid = 'public.meetings'::regclass AND c.conname = 'meetings_place';

-- B1. Where each branch's messages would go today: its active Branch Managers; with none, the region's active
--     Regional Directors; with none, the National Coordinators. Followers counts who could write to it.
SELECT b.name AS branch, rg.name AS region,
       (SELECT count(*) FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
        WHERE r.role = 'branch_manager' AND p.branch_id = b.id AND p.status = 'active' AND p.deleted_at IS NULL) AS active_bms,
       (SELECT count(*) FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
        WHERE r.role = 'regional_director' AND r.region_id = b.region_id AND p.status = 'active' AND p.deleted_at IS NULL) AS active_rds,
       CASE
         WHEN EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                      WHERE r.role = 'branch_manager' AND p.branch_id = b.id AND p.status = 'active' AND p.deleted_at IS NULL) THEN 'Branch Managers'
         WHEN EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                      WHERE r.role = 'regional_director' AND r.region_id = b.region_id AND p.status = 'active' AND p.deleted_at IS NULL) THEN 'Regional Director'
         ELSE 'National Coordinators' END AS messages_go_to,
       (SELECT count(*) FROM public.user_followed_branches f JOIN public.profiles p ON p.id = f.user_id
        WHERE f.branch_id = b.id AND p.status = 'active' AND p.deleted_at IS NULL) AS active_followers
FROM public.branches b JOIN public.regions rg ON rg.id = b.region_id
WHERE b.deleted_at IS NULL
ORDER BY rg.name, b.name;

-- B2. Before: nothing of Contact us exists yet; the item types do not include 'contact_message'.
SELECT to_regclass('public.contact_messages') IS NULL AS no_contact_messages_table,
       to_regclass('public.contact_message_posts') IS NULL AS no_posts_table,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'notifications_entity_type_check') NOT LIKE '%contact_message%' AS notice_types_without_it,
       (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'recycle_bin_audit_log_item_type_check') NOT LIKE '%contact_message%' AS recycle_types_without_it,
       public.notification_type('contact_message_received') AS received_type_before,
       public.notification_email_mode('contact_message_received') AS received_email_before;
