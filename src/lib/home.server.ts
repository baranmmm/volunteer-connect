// Server-only: the home branch's public details (public_branch_home is executable by the service role only). Only the
// public fields come back: name, donate link, charity number, contact email and social links.
import { homeBranchSchema, type HomeBranch } from "@/lib/home";

export async function fetchHomeBranch(name: string): Promise<HomeBranch | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("public_branch_home", { p_name: name });
  if (error) throw new Error("Home branch unavailable");
  if (data === null) return null;
  return homeBranchSchema.parse(data);
}
