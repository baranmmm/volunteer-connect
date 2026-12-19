/**
 * The home page (/): which branch it is for and its project cards. Edit this file to change them; the texts are in
 * src/locales/{en,tr}.json under "home" (project titles and lines under home.projects.items.<id>).
 *
 * - homeBranch: the branch whose public events and gallery photos the page shows, and whose Branch settings give the
 *   donate link, charity number, contact email and social links (matched by name, case-insensitive).
 * - fallbackEmail: the contact address until the branch's contact email is set in Branch settings.
 * - ogImage: a fixed link-preview image (a file in public/, 1200 x 630 JPEG, e.g. "/home/preview.jpg"); null keeps the
 *   default preview photo. Previews are cached by WhatsApp, LinkedIn and others, so it is never a changing photo.
 * - projects: each card links to its page on dialoguesociety.org. Its photo is `image` (a file in public/, e.g.
 *   "/home/projects/iftars.jpg") when set; otherwise the newest public gallery photo of one of our events whose title
 *   contains one of `keywords` (case-insensitive); otherwise a brand-colour card.
 */
export type HomeProject = {
  id: "christmas-dinners" | "iftars" | "chickpea" | "open-doors";
  url: string;
  keywords: string[];
  image?: string | null;
};

export const HOME = {
  homeBranch: "Medway",
  fallbackEmail: "medway@dialoguesociety.org",
  dialogueSocietyUrl: "https://www.dialoguesociety.org/",
  ogImage: null as string | null,
  projects: [
    {
      id: "christmas-dinners",
      url: "https://www.dialoguesociety.org/project/christmas-community-dinners/",
      keywords: ["christmas", "noel", "yılbaşı"],
      image: null,
    },
    {
      id: "iftars",
      url: "https://www.dialoguesociety.org/project/dialogue-iftars/",
      keywords: ["iftar", "ramadan", "ramazan"],
      image: null,
    },
    {
      id: "chickpea",
      url: "https://www.dialoguesociety.org/project/the-life-of-a-chickpea/",
      keywords: ["chickpea", "noah", "ashure", "aşure"],
      image: null,
    },
    {
      id: "open-doors",
      url: "https://www.dialoguesociety.org/project/open-doors/",
      keywords: ["open doors", "open door"],
      image: null,
    },
  ] satisfies HomeProject[] as HomeProject[],
};
