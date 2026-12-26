import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import fa from "./locales/fa.json";
import en from "./locales/en.json";

export type SupportedLanguage = "fa" | "en";

const supportedLanguages: SupportedLanguage[] = ["fa", "en"];
const languagePreferenceKey = "toloou.language.preference";

function normalizeSupportedLanguage(language?: string | null): SupportedLanguage | undefined {
  const baseLanguage = language?.trim().toLowerCase().split(/[-_]/)[0];
  return supportedLanguages.find((supported) => supported === baseLanguage);
}

function detectDeviceLanguage(): SupportedLanguage {
  if (typeof navigator === "undefined") return "fa";

  const preferredLanguages = navigator.languages?.length
    ? navigator.languages
    : [navigator.language];

  for (const preferredLanguage of preferredLanguages) {
    const supportedLanguage = normalizeSupportedLanguage(preferredLanguage);
    if (supportedLanguage) return supportedLanguage;
  }

  return "fa";
}

function getManualLanguagePreference(): SupportedLanguage | undefined {
  if (typeof window === "undefined") return undefined;

  try {
    return normalizeSupportedLanguage(window.localStorage.getItem(languagePreferenceKey));
  } catch {
    return undefined;
  }
}

function getInitialLanguage(): SupportedLanguage {
  return getManualLanguagePreference() ?? detectDeviceLanguage();
}

function syncDocumentDirection(language: string): void {
  if (typeof document === "undefined") return;

  const locale = normalizeSupportedLanguage(language) ?? "fa";
  document.documentElement.lang = locale;
  document.documentElement.dir = i18n.dir(locale);
}

void i18n.use(initReactI18next).init({
  resources: {
    fa: { translation: fa },
    en: { translation: en },
  },
  lng: getInitialLanguage(),
  fallbackLng: "fa",
  supportedLngs: supportedLanguages,
  interpolation: {
    escapeValue: false,
  },
});

syncDocumentDirection(getInitialLanguage());
i18n.on("languageChanged", syncDocumentDirection);

export function setLanguagePreference(language: SupportedLanguage): void {
  try {
    window.localStorage.setItem(languagePreferenceKey, language);
  } catch {
    // Keep the in-memory language change available when storage is blocked.
  }

  void i18n.changeLanguage(language);
}

export function followDeviceLanguage(): void {
  try {
    window.localStorage.removeItem(languagePreferenceKey);
  } catch {
    // Device language detection can still work without persistent storage.
  }

  void i18n.changeLanguage(detectDeviceLanguage());
}

if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    if (!getManualLanguagePreference()) {
      void i18n.changeLanguage(detectDeviceLanguage());
    }
  });
}

export default i18n;
