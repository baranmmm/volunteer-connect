import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/app/head";
import { PublicShell } from "@/components/public/PublicShell";
import { FeedbackLinkPage } from "@/components/feedback/FeedbackLinkPage";
import { noReferrer, validateTokenSearch } from "@/components/public/link-search";

/** Public: the thank-you email's feedback link (/e/feedback?t=). Saving needs a click (mail scanners open links). */
export const Route = createFileRoute("/e/feedback")({
  ssr: false,
  validateSearch: validateTokenSearch,
  head: () => {
    const head = pageHead(
      "Event feedback",
      "Tell us what you thought of a Dialogue Society event.",
    );
    return { meta: [...head.meta, noReferrer] };
  },
  component: FeedbackPage,
});

function FeedbackPage() {
  const { t } = Route.useSearch();
  return (
    <PublicShell>
      <FeedbackLinkPage token={t} />
    </PublicShell>
  );
}
