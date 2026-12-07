import {
  dsfrGlobals,
  getUIKitThemesFromGlobals,
  whiteLabelGlobals,
} from '@gouvfr-lasuite/ui-components';

const themesWhiteLabel = getUIKitThemesFromGlobals(whiteLabelGlobals, {
  prefix: 'default',
  variants: ['light', 'dark'],
  overrides: {
    globals: {
      spacing: {
        '0': '0rem',
        none: '0rem',
        auto: 'auto',
        bx: '2.2rem',
        full: '100%',
        '3xs': '0.25rem',
        '2xs': '0.375rem',
      },
      font: {
        families: {
          base: 'Inter Variable, Roboto Flex Variable, sans-serif',
          accent: 'Inter Variable, Roboto Flex Variable, sans-serif',
        },
      },
    },
  },
});

/**
 * The dark variant of a theme is named `<theme>-dark`, except the one of
 * `default` which replaces the generic `dark` theme of Cunningham.
 */
const themeDefault = {
  default: themesWhiteLabel['default-light'],
  dark: themesWhiteLabel['default-dark'],
};

const themesDSFRVariants = getUIKitThemesFromGlobals(dsfrGlobals, {
  prefix: 'dsfr',
  variants: ['light', 'dark'],
  overrides: {
    globals: {
      font: {
        families: {
          base: 'Marianne, Inter Variable, Roboto Flex Variable, sans-serif',
          accent: 'Marianne, Inter Variable, Roboto Flex Variable, sans-serif',
        },
      },
    },
  },
});

const themesDSFR = {
  dsfr: themesDSFRVariants['dsfr-light'],
  'dsfr-dark': themesDSFRVariants['dsfr-dark'],
};

const docsTokens = {
  themes: {
    ...themeDefault,
    ...themesDSFR,
  },
};

export default docsTokens;
