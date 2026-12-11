import {
  ContextMenuProvider,
  CunninghamProvider,
} from '@gouvfr-lasuite/ui-components';

import { useCunninghamTheme } from '@/cunningham';
import { useLocales } from '@/i18n/useLocale';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useCunninghamTheme();
  const currentLocale = useLocales();

  return (
    <CunninghamProvider theme={theme} currentLocale={currentLocale}>
      <ContextMenuProvider>{children}</ContextMenuProvider>
    </CunninghamProvider>
  );
}
