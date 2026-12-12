import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/app/head";
import { PublicShell } from "@/components/public/PublicShell";
import { DonatePanel } from "@/components/donate/DonatePanel";

/**
 * Public donate page (/e/donate): the app's donate form for anyone, signed in or not. The thank-you and "Sorry we
 * missed you" emails link here when the event's branch has no donate URL of its own.
 */
export const Route = createFileRoute("/e/donate")({
  ssr: false,
  head: () =>
    pageHead(
      "Donate",
      "Support the Dialogue Society: choose a donation type, amount and cause, then pay securely on the Dialogue Society website.",
    ),
  component: PublicDonatePage,
});

function PublicDonatePage() {
  return (
    <PublicShell>
      <div data-testid="public-donate-page" className="mx-auto max-w-2xl">
        <DonatePanel />
      </div>
    </PublicShell>
  );
}
