import type { ReactNode } from "react";
import { PublicTopBar } from "@/components/public/PublicTopBar";
import { PublicFooter } from "@/components/public/PublicFooter";

/**
 * Layout of the signed-out public pages without the landing sections (/events/:id, the email-link pages): the public
 * top bar and the small footer (language switch and privacy notice link).
 */
export function PublicShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const width = wide ? "max-w-7xl" : "max-w-5xl";
  return (
    <div className="min-h-screen bg-background">
      <PublicTopBar />
      {/* The wide layout (/events with its map) fills the screen, so the footer never jumps while the list loads. */}
      <main className={`mx-auto ${width} px-4 py-6 sm:px-6 ${wide ? "min-h-screen" : ""}`}>
        {children}
      </main>
      <PublicFooter className={width} />
    </div>
  );
}
