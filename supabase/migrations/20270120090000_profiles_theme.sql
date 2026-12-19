-- Dark mode: each member's theme choice (System, Light or Dark), saved on their profile so it follows them across
-- devices. Like preferred_language, members change it on their own row only: a column grant plus the existing own-row
-- UPDATE policy on profiles (no new function, no RLS change). Additive: every existing profile starts on 'system'.
ALTER TABLE public.profiles
  ADD COLUMN theme text NOT NULL DEFAULT 'system'
  CONSTRAINT profiles_theme_check CHECK (theme IN ('system', 'light', 'dark'));

GRANT UPDATE (theme) ON public.profiles TO authenticated;
