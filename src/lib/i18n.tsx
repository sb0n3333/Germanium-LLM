import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import beBY from "../locales/be-BY.json";
import deDE from "../locales/de-DE.json";
import enGB from "../locales/en-GB.json";
import enUS from "../locales/en-US.json";
import ruRU from "../locales/ru-RU.json";
import ukUA from "../locales/uk-UA.json";

export type Locale =
  | "en-GB"
  | "en-US"
  | "ru-RU"
  | "de-DE"
  | "uk-UA"
  | "be-BY";

export type LocaleSetting = Locale | "system";

export const LOCALES: { value: LocaleSetting; label: string }[] = [
  { value: "system", label: "System" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-US", label: "English (US)" },
  { value: "ru-RU", label: "Русский" },
  { value: "de-DE", label: "Deutsch" },
  { value: "uk-UA", label: "Українська" },
  { value: "be-BY", label: "Беларуская" },
];

const DICTS: Record<Locale, Record<string, string>> = {
  "en-GB": enGB,
  "en-US": enUS,
  "ru-RU": ruRU,
  "de-DE": deDE,
  "uk-UA": ukUA,
  "be-BY": beBY,
};

const STORAGE_KEY = "germanium.locale";

function systemLocale(): Locale {
  const languages =
    typeof navigator !== "undefined" && navigator.languages?.length
      ? navigator.languages
      : typeof navigator !== "undefined"
        ? [navigator.language]
        : [];

  for (const raw of languages) {
    const value = raw.toLowerCase();
    if (value.startsWith("ru")) return "ru-RU";
    if (value.startsWith("uk")) return "uk-UA";
    if (value.startsWith("be")) return "be-BY";
    if (value.startsWith("de")) return "de-DE";
    if (value === "en-us") return "en-US";
    if (value.startsWith("en")) return "en-GB";
  }

  return "en-GB";
}

function loadSetting(): LocaleSetting {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "system") return "system";
  if (stored && stored in DICTS) return stored as Locale;
  return "system";
}

type I18nValue = {
  locale: Locale;
  setting: LocaleSetting;
  setLocale: (locale: LocaleSetting) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [setting, setSetting] = useState<LocaleSetting>(loadSetting);
  const [system, setSystem] = useState<Locale>(systemLocale);

  useEffect(() => {
    const onLanguageChange = () => setSystem(systemLocale());
    window.addEventListener("languagechange", onLanguageChange);
    return () =>
      window.removeEventListener("languagechange", onLanguageChange);
  }, []);

  const locale = setting === "system" ? system : setting;

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, setting);
    document.documentElement.lang = locale;
  }, [setting, locale]);

  const value = useMemo<I18nValue>(() => {
    const dict = DICTS[locale];
    const fallback = DICTS["en-GB"];
    return {
      locale,
      setting,
      setLocale: setSetting,
      t: (key, vars) => {
        let text = dict[key] ?? fallback[key] ?? key;
        if (vars) {
          for (const [k, v] of Object.entries(vars)) {
            text = text.split(`{${k}}`).join(String(v));
          }
        }
        return text;
      },
    };
  }, [locale, setting]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}
