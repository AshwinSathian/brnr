import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocales } from 'expo-localization';

import en from '../locales/en.json';

const resources = {
  en: { translation: en },
} as const;

// Determine the best supported locale from the device's locale list.
function detectLocale(): string {
  try {
    const locales = getLocales();
    for (const { languageCode } of locales) {
      if (languageCode && languageCode in resources) {
        return languageCode;
      }
    }
  } catch {
    // expo-localization may throw in test environments.
  }
  return 'en';
}

// initImmediate: false allows synchronous init (resources are bundled, no async fetch).
void i18n.use(initReactI18next).init({
  lng: detectLocale(),
  fallbackLng: 'en',
  resources,
  interpolation: {
    escapeValue: false,
  },
  initAsync: false,
});

export default i18n;
