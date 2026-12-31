import assets from './assets.json';

export const DICTATION_ASSETS_PATH = `/assets/dictation/${assets.commit}`;

/** Sample rate the speech recognition expects. */
export const DICTATION_SAMPLE_RATE = 16000;

/** The languages each model file recognizes. */
const DICTATION_MODELS: Record<string, string[]> = {
  'fr-de': ['fr', 'de'],
  'en-es-it-pt': ['en', 'es', 'it', 'pt'],
};

export const getDictationModel = (locale = '') => {
  const language = locale.split(/[-_]/)[0].toLowerCase();
  const model = Object.keys(DICTATION_MODELS).find((name) =>
    DICTATION_MODELS[name].includes(language),
  );

  return model ? { model, language } : undefined;
};
