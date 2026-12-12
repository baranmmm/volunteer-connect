import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { postEventContext } from "@/lib/email/outbox.server";

// The thank-you and "Sorry we missed you" emails' links, read by the sender at send time (email_post_event_context).
const ORIGIN = "https://hub.example.org";
const REG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const admin = (data: unknown, error: unknown = null) => {
  const calls: { fn: string; args: unknown }[] = [];
  const client = {
    rpc: (fn: string, args: unknown) => {
      calls.push({ fn, args });
      return Promise.resolve({ data, error });
    },
  } as unknown as SupabaseClient<Database>;
  return { client, calls };
};

describe("postEventContext", () => {
  it("the branch's donate link, the gallery when there are photos, the next events", async () => {
    const next = {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Iftar",
      start_at: "2027-06-10T17:30:00Z",
      start_date: null,
      all_day: false,
    };
    const { client, calls } = admin({
      donate_url: "https://donate.example.org/camden",
      has_photos: true,
      next_events: [next, { id: 3 }, "junk"],
    });
    expect(await postEventContext(client, REG, ORIGIN)).toEqual({
      donateUrl: "https://donate.example.org/camden",
      photosUrl: `${ORIGIN}/#landing-gallery-title`,
      nextEvents: [next],
    });
    expect(calls).toEqual([{ fn: "email_post_event_context", args: { p_registration: REG } }]);
  });

  it("no donate link (or not https): the public donate page; no photos: no gallery link", async () => {
    for (const donate_url of [null, "http://insecure.example.org", "javascript:alert(1)"]) {
      const { client } = admin({ donate_url, has_photos: false, next_events: [] });
      expect(await postEventContext(client, REG, ORIGIN)).toEqual({
        donateUrl: `${ORIGIN}/e/donate`,
        photosUrl: null,
        nextEvents: [],
      });
    }
  });

  it("a read error throws context_unavailable, as the event context read does (never sent without its links)", async () => {
    const { client } = admin(null, { message: "boom" });
    await expect(postEventContext(client, REG, ORIGIN)).rejects.toThrow("context_unavailable");
  });
});
