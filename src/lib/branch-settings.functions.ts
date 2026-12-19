import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireMember } from "@/lib/require-member";

/** A branch's settings for its managers: the donate link in the thank-you and "Sorry we missed you" emails. */
const optionalText = z.string().nullable().optional().default(null);
const branchSettingsSchema = z.object({
  branch_id: z.string().uuid(),
  name: z.string(),
  donate_url: z.string().nullable(),
  // The home page footer (20270119090000): shown only when set.
  charity_number: optionalText,
  contact_email: optionalText,
  facebook_url: optionalText,
  instagram_url: optionalText,
  x_url: optionalText,
  youtube_url: optionalText,
  linkedin_url: optionalText,
});

/** The public details a branch shows on the home page, in form order. */
export const BRANCH_PUBLIC_FIELDS = [
  "charity_number",
  "contact_email",
  "facebook_url",
  "instagram_url",
  "x_url",
  "youtube_url",
  "linkedin_url",
] as const;
export type BranchPublicField = (typeof BRANCH_PUBLIC_FIELDS)[number];
export type BranchSettings = z.infer<typeof branchSettingsSchema>;

/**
 * The branches this user manages, with their settings: a Branch Manager their branch, a Regional Director every branch
 * of their region. get_branch_settings decides (it refuses any other branch), so a wrong guess here only hides a row.
 */
export const listBranchSettings = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .handler(async ({ context }): Promise<BranchSettings[]> => {
    const [roles, profile] = await Promise.all([
      context.supabase.from("user_roles").select("role, region_id").eq("user_id", context.userId),
      context.supabase.from("profiles").select("branch_id").eq("id", context.userId).maybeSingle(),
    ]);
    if (roles.error) throw new Error(roles.error.message);
    if (profile.error) throw new Error(profile.error.message);
    const ids = new Set<string>();
    if (roles.data.some((r) => r.role === "branch_manager") && profile.data?.branch_id)
      ids.add(profile.data.branch_id);
    const regions = roles.data
      .filter((r) => r.role === "regional_director" && r.region_id)
      .map((r) => r.region_id as string);
    if (regions.length) {
      const branches = await context.supabase
        .from("branches")
        .select("id")
        .in("region_id", regions)
        .is("deleted_at", null);
      if (branches.error) throw new Error(branches.error.message);
      for (const b of branches.data) ids.add(b.id);
    }
    const settings = await Promise.all(
      [...ids].map(async (id) => {
        const result = await context.supabase.rpc("get_branch_settings", { p_branch: id });
        return result.error ? null : branchSettingsSchema.parse(result.data);
      }),
    );
    return settings
      .filter((s): s is BranchSettings => s !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  });

/** Sets (or clears, with an empty value) a branch's donate link: https only, up to 500 characters. */
export const setBranchDonateUrl = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(z.object({ branchId: z.string().uuid(), url: z.string().max(500) }))
  .handler(async ({ data, context }): Promise<BranchSettings> => {
    const result = await context.supabase.rpc("set_branch_donate_url", {
      p_branch: data.branchId,
      p_url: data.url,
    });
    if (result.error) throw new Error(result.error.message);
    return branchSettingsSchema.parse(result.data);
  });

/** Sets the branch's home page details (an empty value clears one); the database checks every field. */
export const setBranchPublicInfo = createServerFn({ method: "POST" })
  .middleware([requireMember])
  .inputValidator(
    z.object({
      branchId: z.string().uuid(),
      info: z.object({
        charity_number: z.string().max(30),
        contact_email: z.string().max(254),
        facebook_url: z.string().max(500),
        instagram_url: z.string().max(500),
        x_url: z.string().max(500),
        youtube_url: z.string().max(500),
        linkedin_url: z.string().max(500),
      }),
    }),
  )
  .handler(async ({ data, context }): Promise<BranchSettings> => {
    const result = await context.supabase.rpc("set_branch_public_info", {
      p_branch: data.branchId,
      p: data.info,
    });
    if (result.error) throw new Error(result.error.message);
    return branchSettingsSchema.parse(result.data);
  });
