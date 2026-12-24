import {
  Button,
  ButtonProps,
  DropdownMenu,
  DropdownMenuItem,
  useModal,
} from '@gouvfr-lasuite/ui-components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createGlobalStyle, css } from 'styled-components';

import BubbleTextIcon from '@/assets/icons/ui-kit/bubble-text.svg';
import DocIcon from '@/assets/icons/ui-kit/doc.svg';
import LegalIcon from '@/assets/icons/ui-kit/legal.svg';
import HelpIcon from '@/assets/icons/ui-kit/question-mark.svg';
import WandAndStarsIcon from '@/assets/icons/ui-kit/wand-and-stars.svg';
import { Box } from '@/components';
import { useConfig } from '@/core';

import { OnBoarding } from './OnBoarding';

const VERSION_TEST_ID = 'help-menu-version';

// HelpMenuStyle is mounted only when isMenuOpen is true so this global
// `.c__dropdown-menu { overflow: visible; }` rule does not affect other dropdowns.
const HelpMenuStyle = createGlobalStyle`
  .c__dropdown-menu {
    overflow: visible;
  }

  .c__dropdown-menu-item[data-testid='${VERSION_TEST_ID}'] {
    color: var(--c--contextuals--content--semantic--neutral--tertiary);
    font-size: var(--c--globals--font--sizes--xs);
    font-weight: 400;
  }
`;

export const HelpMenu = ({
  colorButton,
}: {
  colorButton?: ButtonProps['color'];
}) => {
  const { t } = useTranslation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const modalOnbording = useModal();
  const { data: config } = useConfig();
  const onboardingEnabled = config?.theme_customization?.onboarding?.enabled;
  const documentationUrl = config?.theme_customization?.help?.documentation_url;
  const supportMailto = config?.theme_customization?.help?.support_mailto;
  const legalLinks = config?.theme_customization?.help?.legal_links;
  // The backend answers "NA" when it cannot read its own version.
  const releaseVersion =
    config?.RELEASE_VERSION && config.RELEASE_VERSION !== 'NA'
      ? config.RELEASE_VERSION
      : undefined;
  const repositoryUrl = config?.FRONTEND_REPOSITORY_URL;

  const toggleMenu = useCallback(() => {
    setIsMenuOpen((open) => !open);
  }, []);

  const openExternalLink = useCallback((url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  const openMailto = useCallback((mailto: string) => {
    window.location.href = mailto;
  }, []);

  const hasLegalLinks =
    !!legalLinks?.personal_data ||
    !!legalLinks?.terms_of_use ||
    !!legalLinks?.accessibility_statement ||
    !!legalLinks?.legal_notice;

  const hasEntryAboveVersion =
    !!onboardingEnabled ||
    !!documentationUrl ||
    !!supportMailto ||
    hasLegalLinks;

  /**
   * Every entry of the help menu is optional, so the menu is displayed
   * only when at least one of them is.
   */
  const showHelpMenu = hasEntryAboveVersion || !!releaseVersion;

  const options = useMemo<DropdownMenuItem[]>(
    () => [
      {
        label: t('Get Support', {
          description: 'Help menu link to the support',
        }),
        icon: <BubbleTextIcon aria-hidden="true" width="24" height="24" />,
        callback: () => {
          if (supportMailto) {
            openMailto(supportMailto);
          }
        },
        isHidden: !supportMailto,
      },
      {
        label: t('Documentation', {
          description: 'Help menu link to the documentation',
        }),
        icon: <DocIcon aria-hidden="true" width="24" height="24" />,
        callback: () => {
          if (documentationUrl) {
            openExternalLink(documentationUrl);
          }
        },
        isHidden: !documentationUrl,
      },
      {
        label: t('Onboarding', {
          description: 'Help menu entry replaying the product tour',
        }),
        icon: <WandAndStarsIcon aria-hidden="true" width="24" height="24" />,
        callback: modalOnbording.open,
        isHidden: !onboardingEnabled,
      },
      {
        label: t('Legal', { description: 'Help menu group of legal pages' }),
        icon: <LegalIcon aria-hidden="true" width="24" height="24" />,
        isHidden: !hasLegalLinks,
        children: [
          {
            label: t('Personal data and cookies', {
              description: 'Help menu link to the privacy policy',
            }),
            callback: () => {
              if (legalLinks?.personal_data) {
                openExternalLink(legalLinks.personal_data);
              }
            },
            isHidden: !legalLinks?.personal_data,
          },
          {
            label: t('Terms of use', {
              description: 'Help menu link to the terms of use',
            }),
            callback: () => {
              if (legalLinks?.terms_of_use) {
                openExternalLink(legalLinks.terms_of_use);
              }
            },
            isHidden: !legalLinks?.terms_of_use,
          },
          {
            label: t('Accessibility statement', {
              description: 'Help menu link to the accessibility statement',
            }),
            callback: () => {
              if (legalLinks?.accessibility_statement) {
                openExternalLink(legalLinks.accessibility_statement);
              }
            },
            isHidden: !legalLinks?.accessibility_statement,
          },
          {
            label: t('Legal notice', {
              description: 'Help menu link to the legal notice',
            }),
            callback: () => {
              if (legalLinks?.legal_notice) {
                openExternalLink(legalLinks.legal_notice);
              }
            },
            isHidden: !legalLinks?.legal_notice,
          },
        ],
      },
      ...(releaseVersion && hasEntryAboveVersion
        ? ([{ type: 'separator' }] satisfies DropdownMenuItem[])
        : []),
      ...(releaseVersion
        ? ([
            {
              label: t('LaSuite Docs v{{version}}', {
                description:
                  'Help menu entry showing the running version of Docs, links to its source code repository',
                version: releaseVersion,
              }),
              testId: VERSION_TEST_ID,
              opensInNewWindow: !!repositoryUrl,
              isDisabled: !repositoryUrl,
              callback: () => {
                if (repositoryUrl) {
                  openExternalLink(repositoryUrl);
                }
              },
            },
          ] satisfies DropdownMenuItem[])
        : []),
    ],
    [
      t,
      supportMailto,
      documentationUrl,
      openMailto,
      modalOnbording.open,
      onboardingEnabled,
      openExternalLink,
      legalLinks,
      hasLegalLinks,
      hasEntryAboveVersion,
      releaseVersion,
      repositoryUrl,
    ],
  );

  if (!showHelpMenu) {
    return null;
  }

  return (
    <>
      {isMenuOpen && <HelpMenuStyle />}
      <Box
        $css={css`
          .c__dropdown-menu-trigger {
            width: fit-content;
            justify-content: flex-start;
          }
        `}
      >
        <DropdownMenu
          options={options}
          isOpen={isMenuOpen}
          onOpenChange={setIsMenuOpen}
        >
          <Box $direction="row" $align="center">
            <Button
              aria-label={t('Open help menu', {
                description:
                  'Accessible name of the button opening the help menu',
              })}
              color={colorButton || 'neutral'}
              variant="tertiary"
              iconPosition="left"
              icon={
                <HelpIcon
                  aria-hidden="true"
                  color="inherit"
                  width="24"
                  height="24"
                />
              }
              onClick={toggleMenu}
            />
          </Box>
        </DropdownMenu>
      </Box>

      <OnBoarding
        isOpen={modalOnbording.isOpen}
        onClose={modalOnbording.close}
      />
    </>
  );
};
