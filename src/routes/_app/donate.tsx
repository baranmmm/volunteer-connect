import { createFileRoute } from "@tanstack/react-router";
import { pageHead } from "@/components/app/head";
import { DonatePanel } from "@/components/donate/DonatePanel";

export const Route = createFileRoute("/_app/donate")({
  head: () =>
    pageHead(
      "Donate",
      "Support the Dialogue Society: choose a donation type, amount and cause, then pay securely on the Dialogue Society website.",
    ),
  component: DonatePanel,
});
