import {
  Button,
  DropdownMenu,
  DropdownMenuOption,
  Icon,
  IconSize,
  useDropdownMenu,
} from '@gouvfr-lasuite/ui-components';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
  COLOR_SCHEME_PREFERENCES,
  ColorSchemePreference,
  isColorSchemePreference,
  useCunninghamTheme,
} from '@/cunningham';

const ICONS: Record<ColorSchemePreference, string> = {
  auto: 'contrast',
  light: 'light_mode',
  dark: 'dark_mode',
};

export const ColorSchemePicker = () => {
  const { t } = useTranslation();
  const { isOpen, setIsOpen } = useDropdownMenu();
  const colorSchemePreference = useCunninghamTheme(
    (state) => state.colorSchemePreference,
  );
  const setColorSchemePreference = useCunninghamTheme(
    (state) => state.setColorSchemePreference,
  );
  const isDarkModeAvailable = useCunninghamTheme(
    (state) => state.isDarkModeAvailable,
  );

  const labels: Record<ColorSchemePreference, string> = useMemo(
    () => ({
      auto: t('Automatic', {
        description:
          'Color scheme option that follows the light or dark mode of the system',
      }),
      light: t('Light', {
        description: 'Color scheme option for a light interface',
      }),
      dark: t('Dark', {
        description: 'Color scheme option for a dark interface',
      }),
    }),
    [t],
  );

  const options: DropdownMenuOption[] = COLOR_SCHEME_PREFERENCES.map(
    (preference) => ({
      label: labels[preference],
      value: preference,
      icon: <Icon name={ICONS[preference]} size={IconSize.SMALL} />,
      isChecked: preference === colorSchemePreference,
    }),
  );

  if (!isDarkModeAvailable) {
    return null;
  }

  return (
    <DropdownMenu
      options={options}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      selectedValues={[colorSchemePreference]}
      onSelectValue={(value) => {
        if (isColorSchemePreference(value)) {
          setColorSchemePreference(value);
        }
      }}
    >
      <Button
        onClick={() => setIsOpen(!isOpen)}
        className="--docs--color-scheme-picker"
        aria-label={t('Color scheme: {{colorScheme}}', {
          description:
            'Accessible label of the button to choose between a light, dark or automatic interface',
          colorScheme: labels[colorSchemePreference],
        })}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        icon={<Icon name={isOpen ? 'arrow_drop_up' : 'arrow_drop_down'} />}
        iconPosition="right"
        size="small"
        color="neutral"
        variant="tertiary"
      >
        <Icon name={ICONS[colorSchemePreference]} size={IconSize.SMALL} />
      </Button>
    </DropdownMenu>
  );
};
