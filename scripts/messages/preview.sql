-- Read-only preview for 20261228090000_messages.sql (production SQL editor, SELECT only). Nothing here writes.
--
-- What the migration changes:
-- * New tables, empty except one: conversations, conversation_members, messages, user_blocks, message_reports, and
--   contact_message_reads (read state and mute of Contact us threads, filled for existing threads: see M4).
-- * No existing row changes. Contact us threads stay in contact_messages / contact_message_posts; the Messages inbox
--   reads them next to direct conversations.
-- * Notices: new kinds message_received ("message") and message_reported ("review", emailed at once); message and
--   Contact us notices leave the bell list and counts (they are counted on the Messages icon); bell "Mark all as read"
--   leaves them alone. claim_push_batch returns the sender's name for message notices.
-- * Privacy notice 1.8: everyone confirms the new version at their next visit (M5).

-- M1. Before: none of the new tables exist; privacy notice version and the type of the new notice kinds.
SELECT to_regclass('public.conversations') IS NULL AS no_conversations,
       to_regclass('public.messages') IS NULL AS no_messages,
       to_regclass('public.user_blocks') IS NULL AS no_blocks,
       to_regclass('public.message_reports') IS NULL AS no_reports,
       to_regclass('public.contact_message_reads') IS NULL AS no_contact_reads,
       public.privacy_notice_version() AS privacy_version_before,
       public.notification_type('message_received') AS message_type_before;

-- M2. Who could write to whom after the migration, per branch: active members (volunteers, trustees, BMs) who can
--     write to each other, and the region's active RDs they can also reach. Followers never take part.
SELECT rg.name AS region, b.name AS branch,
       count(*) FILTER (WHERE r.role = 'volunteer') AS volunteers,
       count(*) FILTER (WHERE r.role = 'trustee') AS trustees,
       count(*) FILTER (WHERE r.role = 'branch_manager') AS branch_managers,
       (SELECT count(*) FROM public.user_roles x JOIN public.profiles p ON p.id = x.user_id
        WHERE x.role = 'regional_director' AND x.region_id = b.region_id AND p.status = 'active' AND p.deleted_at IS NULL) AS region_rds
FROM public.branches b JOIN public.regions rg ON rg.id = b.region_id
LEFT JOIN public.profiles p ON p.branch_id = b.id AND p.status = 'active' AND p.deleted_at IS NULL
LEFT JOIN public.user_roles r ON r.user_id = p.id AND r.role IN ('volunteer', 'trustee', 'branch_manager')
WHERE b.deleted_at IS NULL
GROUP BY rg.name, b.name, b.region_id ORDER BY rg.name, b.name;

-- M3. Who would review a report from each branch: its active BMs; with none, the region's active RDs; then the NCs.
SELECT rg.name AS region, b.name AS branch,
       CASE
         WHEN EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                      WHERE r.role = 'branch_manager' AND p.branch_id = b.id AND p.status = 'active' AND p.deleted_at IS NULL) THEN 'Branch Managers'
         WHEN EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                      WHERE r.role = 'regional_director' AND r.region_id = b.region_id AND p.status = 'active' AND p.deleted_at IS NULL) THEN 'Regional Director'
         ELSE 'National Coordinators' END AS reports_go_to
FROM public.branches b JOIN public.regions rg ON rg.id = b.region_id
WHERE b.deleted_at IS NULL ORDER BY rg.name, b.name;

-- M4. Contact us threads that get a read state (one row per thread for its sender and each person who answers for
--     the branch). "unread_for_someone" threads will show as unread for those people, exactly as their notices are
--     unread today; all others start as read.
SELECT count(*) AS contact_threads,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.notifications n
         WHERE n.entity_type = 'contact_message' AND n.entity_id = m.id AND n.read_at IS NULL)) AS unread_for_someone,
       sum(1 + cardinality(public.contact_recipients(m.branch_id))) AS read_rows_at_most
FROM public.contact_messages m WHERE m.deleted_at IS NULL;

-- M5. Who will be asked to confirm privacy notice 1.8 (everyone active today has confirmed an earlier version).
SELECT a.notice_version, count(DISTINCT a.user_id) AS people
FROM public.privacy_notice_acceptances a JOIN public.profiles p ON p.id = a.user_id
WHERE p.status = 'active' AND p.deleted_at IS NULL
GROUP BY a.notice_version ORDER BY a.notice_version;

-- M6. Contact us notices that will move from the bell to the Messages icon (unread now).
SELECT kind, count(*) AS unread_notices
FROM public.notifications WHERE entity_type = 'contact_message' AND read_at IS NULL
GROUP BY kind ORDER BY kind;
