import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Mail } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { getMailingCounts } from "@/lib/mailing-list.functions";
import type { MailingFilter } from "@/lib/mailing-list";
import { isNationalCoordinator } from "@/lib/roles";
import { translateError } from "@/lib/i18n";
import { pageHead } from "@/components/app/head";
import { MailingContacts } from "@/components/mailing/MailingContacts";
import { MailingSegments } from "@/components/mailing/MailingSegments";
import { MailingTags } from "@/components/mailing/MailingTags";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/_app/mailing-list")({
  ssr: false,
  head: () =>
    pageHead(
      "Mailing list",
      "The Dialogue Society branch mailing list: contacts, tags and segments for event announcements.",
    ),
  component: MailingListPage,
});

type Tab = "contacts" | "segments" | "tags";

/**
 * Branch Managers: their branch's list (contacts, segments, tags). Regional Directors and National Coordinators: the
 * number of contacts per branch. The database checks every read (mailing_branch(), get_mailing_counts).
 */
function MailingListPage() {
  const { t } = useTranslation(),
    { roles, profile } = useAuth();
  const bm = roles.includes("branch_manager") && !!profile?.branch_id;
  const counts = roles.includes("regional_director") || isNationalCoordinator(roles);
  const [tab, setTab] = useState<Tab>("contacts");
  const [filter, setFilter] = useState<MailingFilter>({});
  if (profile?.status !== "active" || (!bm && !counts))
    return (
      <div role="alert" className="space-y-2">
        <h1 className="text-2xl font-bold">{t("userDetails.notAllowedTitle")}</h1>
        <p className="text-muted-foreground">{t("errors.notAllowed")}</p>
      </div>
    );
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 text-3xl font-bold">
          <Mail className="size-7 text-primary" />
          {t("navigation.mailingList")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(bm ? "mailing.intro" : "mailing.countsIntro")}
        </p>
      </header>
      {bm ? (
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-w-0 space-y-5">
          <TabsList
            aria-label={t("navigation.mailingList")}
            className="h-auto w-full justify-start gap-1 sm:w-auto"
          >
            {(["contacts", "segments", "tags"] as const).map((value) => (
              <TabsTrigger
                key={value}
                value={value}
                data-testid={`mailing-tab-${value}`}
                className="min-h-11 flex-1 px-3"
              >
                {t(`mailing.tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="contacts">
            <MailingContacts filter={filter} onFilter={setFilter} />
          </TabsContent>
          <TabsContent value="segments">
            <MailingSegments
              onShow={(f) => {
                setFilter(f);
                setTab("contacts");
              }}
            />
          </TabsContent>
          <TabsContent value="tags">
            <MailingTags />
          </TabsContent>
        </Tabs>
      ) : (
        <MailingCounts />
      )}
    </div>
  );
}

/** Contacts per branch (numbers only): a Regional Director's region, or every branch for National Coordinators. */
function MailingCounts() {
  const { t } = useTranslation();
  const countsFn = useServerFn(getMailingCounts);
  const counts = useQuery({ queryKey: ["mailing-counts"], queryFn: () => countsFn() });
  if (counts.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {translateError(counts.error)}
      </p>
    );
  if (counts.isLoading) return <p className="text-muted-foreground">{t("common.loading")}</p>;
  const rows = counts.data ?? [];
  const total = rows.reduce((sum, r) => sum + r.contacts, 0);
  return (
    <div className="overflow-x-auto border-y">
      <table data-testid="mailing-counts-table" className="w-full text-left text-sm">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-3 font-medium">
              {t("mailing.columns.branch")}
            </th>
            <th scope="col" className="px-3 py-3 text-right font-medium">
              {t("mailing.columns.contacts")}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.branch_id} data-testid="mailing-count-row" data-branch-id={r.branch_id}>
              <td className="px-3 py-3">{r.branch}</td>
              <td
                className="px-3 py-3 text-right"
                data-testid="mailing-count-value"
                data-count={r.contacts}
              >
                {r.contacts}
              </td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="px-3 py-3">{t("mailing.total")}</td>
            <td
              className="px-3 py-3 text-right"
              data-testid="mailing-count-total"
              data-count={total}
            >
              {total}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
