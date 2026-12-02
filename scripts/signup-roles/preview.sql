-- READ-ONLY preview for migration 20261223090000_signup_roles_by_manager.sql, and for turning off "Confirm email".
-- Run in the Supabase SQL editor on production. It only SELECTs: no table, row or setting is changed.
--
-- The migration changes no existing row. It adds a read rule (Branch Managers see the followers of their branch),
-- new notice kinds, wider Branch Manager role choices, and an optional application note. The rows below show what
-- that means on today's data:
--   1. SUMMARY: followers, Branch Managers, open applications, and auth users who never confirmed their email.
--   2. One row per branch: how many followers its Branch Managers will now see on the Users page, and who those
--      managers are (or that the branch has none, so nobody would be told when someone joins it).
--   3. One row per auth user who has not confirmed their email (they cannot sign in until confirmed; see the end of
--      this file for the proposed fix, which is NOT run here).
WITH
followers AS (
  SELECT p.id, p.created_at, f.branch_id
  FROM public.profiles p JOIN public.user_followed_branches f ON f.user_id = p.id
  WHERE p.deleted_at IS NULL AND p.status = 'active' AND public.is_follower(p.id)
),
managers AS (
  SELECT p.branch_id, string_agg(coalesce(nullif(p.full_name, ''), '(no name)'), ', ' ORDER BY p.full_name) AS names,
         count(*) AS n
  FROM public.profiles p
  WHERE p.deleted_at IS NULL AND p.status = 'active' AND p.branch_id IS NOT NULL AND public.has_role(p.id, 'branch_manager')
  GROUP BY p.branch_id
),
unconfirmed AS (
  SELECT u.id, u.email, u.created_at, u.last_sign_in_at, p.full_name, p.deleted_at IS NOT NULL AS profile_deleted
  FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.email_confirmed_at IS NULL
)
SELECT * FROM (
  SELECT 0 AS sort, 'SUMMARY' AS what,
    (SELECT count(DISTINCT id) FROM followers) || ' active followers; '
      || (SELECT count(DISTINCT id) FROM followers WHERE created_at > now() - interval '14 days') || ' joined in the last 14 days ("New")' AS detail,
    (SELECT count(*) FROM public.profiles p WHERE p.deleted_at IS NULL AND p.status = 'active' AND public.has_role(p.id, 'branch_manager'))
      || ' active Branch Managers; '
      || (SELECT count(*) FROM public.volunteer_applications WHERE status = 'submitted' AND deleted_at IS NULL) || ' open volunteer applications' AS detail2,
    (SELECT count(*) FROM unconfirmed) || ' auth users with an unconfirmed email ('
      || (SELECT count(*) FROM unconfirmed WHERE NOT coalesce(profile_deleted, false)) || ' with an active or missing profile)' AS detail3,
    NULL::timestamptz AS created_at
  UNION ALL
  SELECT 1, 'branch: ' || b.name,
    (SELECT count(DISTINCT f.id) FROM followers f WHERE f.branch_id = b.id) || ' followers now visible to its Branch Managers; '
      || (SELECT count(DISTINCT f.id) FROM followers f WHERE f.branch_id = b.id AND f.created_at > now() - interval '14 days') || ' new',
    CASE WHEN m.n IS NULL THEN 'NO active Branch Manager: nobody is told when someone joins'
         ELSE m.n || ' Branch Manager(s): ' || m.names END,
    NULL, NULL
  FROM public.branches b LEFT JOIN managers m ON m.branch_id = b.id
  WHERE b.deleted_at IS NULL
  UNION ALL
  SELECT 2, 'unconfirmed: ' || coalesce(u.email, '(no email)'),
    coalesce(nullif(u.full_name, ''), '(no profile name)') || CASE WHEN u.profile_deleted THEN ' [profile deleted]' ELSE '' END,
    CASE WHEN u.last_sign_in_at IS NULL THEN 'never signed in' ELSE 'last sign-in ' || u.last_sign_in_at::date END,
    NULL, u.created_at
  FROM unconfirmed u
) r
ORDER BY sort, what;

-- PROPOSAL ONLY (not run by this file, not part of the migration). Once "Confirm email" is off, an account that was
-- never confirmed still cannot sign in. To let the listed people in, one statement in the SQL editor confirms them:
--
--   UPDATE auth.users SET email_confirmed_at = now()
--   WHERE email_confirmed_at IS NULL
--     AND id IN (SELECT id FROM public.profiles WHERE deleted_at IS NULL);
--
-- It skips accounts whose profile was deleted. Run it only after reviewing the rows above.
