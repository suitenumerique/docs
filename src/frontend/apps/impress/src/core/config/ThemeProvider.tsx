import { CunninghamProvider } from '@gouvfr-lasuite/ui-components';

import { useColorSchemeListener, useCunninghamTheme } from '@/cunningham';
import { useLocales } from '@/i18n/useLocale';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useCunninghamTheme();
  const currentLocale = useLocales();
  useColorSchemeListener();

  return (
    <CunninghamProvider theme={theme} currentLocale={currentLocale}>
      {children}
    </CunninghamProvider>
  );
}
