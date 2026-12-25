import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import fa from "./locales/fa.json";
import en from "./locales/en.json";

void i18n.use(initReactI18next).init({
  resources: {
    fa: { translation: fa },
    en: { translation: en },
  },
  lng: "fa",
  fallbackLng: "fa",
  supportedLngs: ["fa", "en"],
  interpolation: {
    escapeValue: false,
  },
});

function syncDocumentDirection(language: string): void {
  const locale = language.startsWith("fa") ? "fa" : "en";
  document.documentElement.lang = locale;
  document.documentElement.dir = i18n.dir(locale);
}

syncDocumentDirection("fa");
i18n.on("languageChanged", syncDocumentDirection);

export default i18n;
