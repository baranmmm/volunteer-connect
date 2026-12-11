# Messages

Direct and group conversations between members, with Contact us threads in the same inbox.
Migration: `supabase/migrations/20261228090000_messages.sql`. Database tests: `src/test/messages-db.test.ts`.
Read-only production preview: `scripts/messages/preview.sql`.

## Who may write to whom (`can_message`)

| Role | Can start a conversation with (active people only) |
| --- | --- |
| Volunteer, trustee, Branch Manager | Volunteers, trustees and BMs of their own branch; the RDs of their branch's region |
| Regional Director | Volunteers, trustees and BMs in their region's branches; every RD and NC |
| National Coordinator (aal2) | RDs, BMs and NCs only (never volunteers or trustees) |
| Follower | Nobody: they write to a branch through Contact us |

A block in either direction stops a new conversation and adding the person to a group. A person who later becomes a
follower still reads their earlier conversations but cannot write in them.

## Reading

- Only active members of a conversation (`left_at IS NULL`) read it, through RLS (`is_conversation_member`) and every
  RPC. Managers, NCs and Recycle Bin tools have no other way in.
- `list_conversations(p_search)` returns direct conversations (`kind: "direct"`) and Contact us threads
  (`kind: "contact"`, `side: "sender" | "team"`), newest first, up to 200. Search covers names, Contact us subjects
  and branches, and message text the caller can see.
- `get_conversation(id)` returns the header and the latest 500 messages (oldest first). Contact us threads include
  `sender_email` for the team only.
- `get_message_counts()` returns `unread` (conversations with unread messages, muted ones excluded) for the Messages
  icon and `reports` (open reports the caller reviews) for Requests.
- `list_message_people(p_search)` is the New message picker: name and role only, up to 50.

## Writing

All write RPCs start with `require_privacy_accepted()`.

| RPC | Rule |
| --- | --- |
| `start_conversation({user_ids, body})` | 1–19 others (20 with the creator); a 1:1 with someone you already share one with continues it |
| `send_message(id, body)` | 1–2,000 characters; Contact us ids go to `reply_contact_message` |
| `add_conversation_members(id, ids)` | Groups only, creator only, max 20 members; people who left can be added again |
| `leave_conversation(id)` | Groups only |
| `hide_conversation(id)` | "Delete" for me: earlier messages stay hidden for me; new ones bring the conversation back |
| `delete_message(id)` | Own messages: the text is removed at once ("Message deleted") |
| `mark_conversation_read(id)`, `set_conversation_muted(id, muted)` | Both kinds |
| `block_user(user, block)`, `list_blocked_users()` | Blocks are visible only to the blocker |
| `report_message({message_id, note})` | A message or Contact us post you can read and did not write |
| `list_message_reports(filter)`, `list_my_message_reports()`, `set_message_report_status(id, status)` | Reviewers / reporter |

Limits: 60 messages an hour (direct messages and Contact us posts together), 10 new conversations and 10 reports a
London day.

## Blocking

The blocked person cannot start a conversation with the blocker or add them. In conversations they already share,
the blocked person's messages sent after the block are hidden from the blocker, and the blocker gets no notice. Others
in a group still see them.

## Reports

`message_reports` keeps a copy of the reported text and time, the note and the reporter. Reviewers:

1. The active BMs of the reporter's branch (for a reporter without a branch: the reported person's branch);
2. if the reported person is one of them, or there is none: the active RDs of the region;
3. if the reported person is one of those, or there is none: the active NCs (aal2).

Reviewers see only the reported message (RLS on `message_reports`), never the conversation. The reported person never
sees the report. Notice kind `message_reported` (type "review", emailed at once), link
`/requests?tab=review&report=<id>`.

## Notices

- `message_received` (type "message"): one notice per conversation while unread. A new message raises
  `payload.count`, moves it to the top and pushes again. Muted members and blockers of the sender get nothing.
- Push: generic title plus the sender's name (`claim_push_batch.actor_name`, read at send time, never for a deleted
  account), never the text. Email: only in the daily summary, so volunteers (no daily summary, `docs/notifications.md`) get no message email.
- Message and Contact us notices are not on the bell (`list_my_notifications*`, `get_unread_notification_counts`).
  Bell "Mark all as read" leaves them; opening the conversation reads them.

## Retention (`purge_expired_conversations`, service role, nightly)

- A conversation with no new message for 24 months, or one every member has left or deleted, is erased with its
  messages and notices. Nothing goes to a Recycle Bin.
- Contact us threads with no new message for 24 months are erased. A thread deleted by its team keeps the Recycle
  Bin's 30 days.
- Reports are erased after 24 months.

Privacy notice 1.8 describes this (`src/content/privacy-notice*.md`).
