import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { HOME } from "@/content/home";

// The home page (/): no auth middleware on purpose (signed-out visitors). The branch is fixed by src/content/home.ts.
export const getHomeBranch = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchHomeBranch } = await import("@/lib/home.server");
  return fetchHomeBranch(HOME.homeBranch);
});

export const homeBranchQuery = queryOptions({
  queryKey: ["home-branch", HOME.homeBranch],
  queryFn: () => getHomeBranch(),
  staleTime: 10 * 60_000,
});
