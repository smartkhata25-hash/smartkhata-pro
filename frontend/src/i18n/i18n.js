// Each language is its own chunk; only the active one is downloaded before the first render.
// Changing the language reloads the page (TopHeader), which loads the other pack.
const translations = {};
if (process.env.NODE_ENV === 'test') {
  translations.en = require('./en.json');
  translations.ur = require('./ur.json');
}
const loaders = { en: () => import('./en.json'), ur: () => import('./ur.json') };

export const getCurrentLanguage = () => {
  return localStorage.getItem('lang') || 'en';
};

export const setLanguage = (lang) => {
  localStorage.setItem('lang', lang);
};

export const loadLanguage = async (language = getCurrentLanguage()) => {
  const lang = loaders[language] ? language : 'en';
  if (!translations[lang]) translations[lang] = (await loaders[lang]()).default;
};

export const t = (key) => {
  const lang = getCurrentLanguage();
  const langPack = translations[lang] || translations.en || Object.values(translations)[0] || {};

  return langPack[key] || key;
};
