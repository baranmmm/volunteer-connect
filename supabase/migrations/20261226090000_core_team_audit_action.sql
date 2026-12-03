-- Core team (20261226090100_core_team_meeting_audience.sql): the audit action for adding a person to or removing them
-- from their branch's Core team. In its own migration: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE public.user_audit_action ADD VALUE IF NOT EXISTS 'core_team_change';
