import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, Filter, Save, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { listMailingContacts, listMailingSegments } from "@/lib/mailing-list.functions";
import {
  cleanFilter,
  contactsCsv,
  filterConditionCount,
  type MailingContact,
  type MailingFilter,
} from "@/lib/mailing-list";
import { formatDate, translateError } from "@/lib/i18n";
import { selectClass } from "@/components/tasks/task-display";
import { MailingContactDialog } from "./MailingContactDialog";
import { MailingFilterBuilder } from "./MailingFilterBuilder";
import { SegmentDialog, type SegmentDraft } from "./MailingSegments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const PAGE = 50;
const EXPORT_PAGE = 5000;

/** The branch's contacts: search, filter (as a segment), open one, save the filter as a segment, export CSV. */
export function MailingContacts({
  filter,
  onFilter,
}: {
  filter: MailingFilter;
  onFilter: (next: MailingFilter) => void;
}) {
  const { t } = useTranslation();
  const listFn = useServerFn(listMailingContacts),
    segmentsFn = useServerFn(listMailingSegments);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [showFilter, setShowFilter] = useState(filterConditionCount(filter) > 0);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<SegmentDraft | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const clean = cleanFilter(filter);
  const segments = useQuery({ queryKey: ["mailing-segments"], queryFn: () => segmentsFn() });
  const contacts = useQuery({
    queryKey: ["mailing-contacts", search, clean, offset],
    queryFn: () => listFn({ data: { search, filter: clean, limit: PAGE, offset } }),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const setFilter = (next: MailingFilter) => {
    onFilter(next);
    setOffset(0);
  };
  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const rows: MailingContact[] = [];
      for (let page = 0; ; page += EXPORT_PAGE) {
        const res = await listFn({
          data: { search, filter: clean, limit: EXPORT_PAGE, offset: page },
        });
        rows.push(...res.contacts);
        if (res.contacts.length < EXPORT_PAGE || rows.length >= res.total) break;
      }
      const blob = new Blob([contactsCsv(rows)], { type: "text/csv;charset=utf-8" });
      const href = URL.createObjectURL(blob),
        a = document.createElement("a");
      a.href = href;
      a.download = `mailing-list-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (e) {
      setError(translateError(e));
    } finally {
      setExporting(false);
    }
  }
  const rows = contacts.data?.contacts ?? [];
  const total = contacts.data?.total ?? 0;
  const conditions = filterConditionCount(filter);
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 lg:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" />
          <Input
            data-testid="mailing-search"
            aria-label={t("mailing.search")}
            placeholder={t("mailing.search")}
            className="h-11 pl-9"
            maxLength={200}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
        </div>
        <select
          aria-label={t("mailing.segments.load")}
          data-testid="mailing-segment-load"
          className={`${selectClass} lg:w-56`}
          value=""
          onChange={(e) => {
            const s = segments.data?.find((x) => x.id === e.target.value);
            if (s) {
              setFilter(s.filter);
              setShowFilter(true);
            }
          }}
        >
          <option value="">{t("mailing.segments.load")}</option>
          {(segments.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          className="h-11"
          data-testid="mailing-filter-toggle"
          aria-expanded={showFilter}
          onClick={() => setShowFilter(!showFilter)}
        >
          <Filter className="size-4" />
          {t("mailing.filter.title")}
          {conditions > 0 && <Badge variant="secondary">{conditions}</Badge>}
        </Button>
        <Button
          variant="outline"
          className="h-11"
          data-testid="mailing-export"
          disabled={exporting || total === 0}
          onClick={() => void exportCsv()}
        >
          <Download className="size-4" />
          {exporting ? t("mailing.exporting") : t("mailing.export")}
        </Button>
      </div>
      {showFilter && (
        <div className="space-y-4 rounded-md border p-4">
          <MailingFilterBuilder value={filter} onChange={setFilter} testId="mailing-filter" />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              data-testid="mailing-filter-clear"
              disabled={conditions === 0}
              onClick={() => setFilter({})}
            >
              {t("mailing.filter.clear")}
            </Button>
            <Button
              data-testid="mailing-filter-save-segment"
              disabled={conditions === 0}
              onClick={() => setDraft({ id: null, name: "", filter: clean })}
            >
              <Save className="size-4" />
              {t("mailing.filter.saveSegment")}
            </Button>
          </div>
        </div>
      )}
      <p data-testid="mailing-total" data-count={total} className="text-sm text-muted-foreground">
        {t("mailing.contactsCount", { count: total })}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {contacts.isError ? (
        <p role="alert" data-testid="mailing-contacts-error" className="text-sm text-destructive">
          {translateError(contacts.error)}
        </p>
      ) : (
        <div className="overflow-x-auto border-y">
          <table data-testid="mailing-contacts-table" className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                {["contact", "tags", "registered", "attended", "joined"].map((key) => (
                  <th key={key} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                    {t(`mailing.columns.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {contacts.isLoading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-muted-foreground">
                    {t("common.loading")}
                  </td>
                </tr>
              ) : rows.length ? (
                rows.map((c) => (
                  <tr key={c.id} data-testid="mailing-contact-row" data-contact-id={c.id}>
                    <td className="min-w-48 px-3 py-3">
                      <button
                        type="button"
                        data-testid="mailing-contact-open"
                        className="text-left font-medium text-primary underline-offset-2 hover:underline"
                        onClick={() => setOpen(c.id)}
                      >
                        {c.full_name || c.email}
                      </button>
                      {c.full_name && (
                        <p className="break-all text-xs text-muted-foreground">{c.email}</p>
                      )}
                    </td>
                    <td className="min-w-32 px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        {c.tags.map((tag) => (
                          <Badge
                            key={tag.id}
                            variant="secondary"
                            data-testid="mailing-contact-row-tag"
                          >
                            {tag.name}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3">{c.registered}</td>
                    <td className="px-3 py-3">{c.attended}</td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {c.joined_at ? formatDate(c.joined_at) : "—"}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={5}
                    data-testid="mailing-contacts-empty"
                    className="py-12 text-center text-muted-foreground"
                  >
                    {t("mailing.empty")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - PAGE))}
        >
          {t("events.previous")}
        </Button>
        <Button
          variant="outline"
          disabled={offset + rows.length >= total}
          onClick={() => setOffset(offset + PAGE)}
        >
          {t("events.next")}
        </Button>
      </div>
      <MailingContactDialog id={open} onClose={() => setOpen(null)} />
      <SegmentDialog draft={draft} onClose={() => setDraft(null)} />
    </div>
  );
}
