// Light, Dark or System (the device setting, the default). The choice lives in this browser (localStorage, ds-theme)
// for everyone, and on the profile (profiles.theme) for members, which src/lib/auth.tsx applies after sign-in so it
// follows them across devices. THEME_SCRIPT runs in <head> before the first paint (server-rendered pages too), so a
// page never flashes the wrong theme; applyTheme keeps <html class="dark">, color-scheme and the browser's
// theme-color in step afterwards, and System follows live changes of the device setting. Printing is always light.
import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";
export const THEMES: readonly Theme[] = ["system", "light", "dark"];
export const THEME_KEY = "ds-theme";
/** The browser bar colours: the light theme's navy, the dark theme's page. */
export const THEME_COLORS = { light: "#0B3A52", dark: "#171B21" } as const;

export const isTheme = (v: unknown): v is Theme => v === "system" || v === "light" || v === "dark";

/** Before the first paint: the stored choice (System when none) and the device setting decide <html class="dark">. */
export const THEME_SCRIPT = `(function(){var t;try{t=window.localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}if(t!=="light"&&t!=="dark")t="system";var d=t==="dark"||(t==="system"&&!!window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var e=document.documentElement;if(d)e.classList.add("dark");else e.classList.remove("dark");e.style.colorScheme=d?"dark":"light";e.setAttribute("data-theme",t)})();`;

function readStored(): Theme {
  try {
    const v = window.localStorage.getItem(THEME_KEY);
    return isTheme(v) ? v : "system";
  } catch {
    return "system";
  }
}

const media = () =>
  typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

let current: Theme = typeof window === "undefined" ? "system" : readStored();
let printing = false;
const listeners = new Set<() => void>();

export const resolveDark = (theme: Theme, deviceDark: boolean) =>
  theme === "dark" || (theme === "system" && deviceDark);
const isDark = () => resolveDark(current, media()?.matches ?? false);

function apply() {
  if (typeof document === "undefined") return;
  const dark = isDark() && !printing;
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
  root.setAttribute("data-theme", current);
  // One colour for an explicit choice; System keeps the two media-matched tags (light and dark).
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = (meta.getAttribute("media") ?? "").includes("dark") ? "dark" : "light";
    meta.content = THEME_COLORS[current === "system" ? scheme : current];
  }
}
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  media()?.addEventListener("change", () => {
    if (current !== "system") return;
    apply();
    emit();
  });
  // Printed pages stay light.
  window.addEventListener("beforeprint", () => {
    printing = true;
    apply();
  });
  window.addEventListener("afterprint", () => {
    printing = false;
    apply();
  });
  // Another tab changed the choice.
  window.addEventListener("storage", (e) => {
    if (e.key !== THEME_KEY) return;
    current = readStored();
    apply();
    emit();
  });
}

export const getTheme = () => current;

/** Choose a theme on this device (remembered in localStorage) and apply it at once. */
export function setTheme(theme: Theme) {
  current = theme;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private mode or storage blocked: the choice still applies to this page.
  }
  apply();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current choice and whether the page is dark now (server render: System, light). */
export function useTheme(): { theme: Theme; dark: boolean } {
  const theme = useSyncExternalStore(subscribe, getTheme, () => "system" as Theme);
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  return { theme, dark };
}
export { apply as applyTheme };
