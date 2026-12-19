const PRINT_LANGUAGES = ["en", "ur"];

// The language a saved document is printed in: the language the user selected for this print wins
// (an explicit English request overrides a stored Urdu document), then the language stored on the
// document, then English. Anything that is not a supported language is ignored.
const resolvePrintLanguage = (requested, stored) => {
  if (PRINT_LANGUAGES.includes(requested)) return requested;
  if (PRINT_LANGUAGES.includes(stored)) return stored;
  return "en";
};

module.exports = { resolvePrintLanguage };
