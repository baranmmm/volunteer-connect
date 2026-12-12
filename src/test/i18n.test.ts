import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import tr from "@/locales/tr.json";
import { errorKey, detectLanguage, LANG_STORAGE_KEY } from "@/lib/i18n";
import { historyChange } from "@/lib/history";

const keys = (o: object, p = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`],
  );

/** Keys repeated inside one object (JSON.parse keeps only the last one, so the first text is lost silently). */
function duplicateKeys(text: string): string[] {
  const stack: (Set<string> | null)[] = [];
  const found: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") stack.push(new Set());
    else if (c === "[") stack.push(null);
    else if (c === "}" || c === "]") stack.pop();
    else if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      const value = text.slice(i + 1, j);
      i = j;
      let k = j + 1;
      while (/\s/.test(text[k] ?? "")) k++;
      const top = stack[stack.length - 1];
      if (text[k] === ":" && top) {
        if (top.has(value)) found.push(value);
        top.add(value);
      }
    }
  }
  return found;
}

describe("language support", () => {
  it("has no key twice in one object", () => {
    for (const lang of ["en", "tr"])
      expect(duplicateKeys(readFileSync(`src/locales/${lang}.json`, "utf8")), lang).toEqual([]);
  });
  it("English and Turkish have exactly the same keys", () => {
    expect(keys(tr).sort()).toEqual(keys(en).sort());
  });
  it("translates role and status names into Turkish", () => {
    expect(tr.common.roles.regional_director).toBe("Bölge Direktörü");
    expect(tr.common.roles.branch_manager).toBe("Şube Yöneticisi");
    expect(tr.common.roles.volunteer).toBe("Gönüllü");
    expect(tr.common.status).toEqual({
      pending: "Onay bekliyor",
      active: "Aktif",
      inactive: "Pasif",
    });
  });
  it("maps known database errors and falls back to a generic error", () => {
    expect(errorKey({ message: "You cannot manage this user" })).toBe("errors.cannotManage");
    expect(errorKey(new Error("Something odd from Postgres"))).toBe("errors.generic");
  });
  it("uses the saved choice before sign-in, else the browser language", () => {
    localStorage.setItem(LANG_STORAGE_KEY, "tr");
    expect(detectLanguage()).toBe("tr");
    localStorage.removeItem(LANG_STORAGE_KEY);
    Object.defineProperty(navigator, "language", { value: "tr-TR", configurable: true });
    expect(detectLanguage()).toBe("tr");
    Object.defineProperty(navigator, "language", { value: "de-DE", configurable: true });
    expect(detectLanguage()).toBe("en");
  });
  it("renders history from structured data", () => {
    expect(
      historyChange({ action: "role_change", old_value: "branch_manager", new_value: "volunteer" }),
    ).toEqual({
      key: "history.roleChange",
      params: { from: "common.roles.branch_manager", to: "common.roles.volunteer" },
    });
    expect(
      historyChange({ action: "status_change", old_value: "pending", new_value: "active" }).key,
    ).toBe("history.approved");
  });
});
