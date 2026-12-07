import { Button } from '@gouvfr-lasuite/ui-components';
import { ReactNode } from 'react';

import { Text } from '@/components';
import { FadeComponent } from '@/components/Effect';
import { CardFloatingBar } from '@/components/FloatingBar';
import { useResponsiveStore } from '@/stores';

import LeftPanelIcon from '../assets/left-panel.svg';
import { useLeftPanelStore } from '../stores';

export const LeftPanelCollapseButton = ({
  ariaLabel,
  buttonTitle,
}: {
  ariaLabel: string;
  buttonTitle?: ReactNode;
}) => {
  const { isPanelOpen, togglePanel } = useLeftPanelStore();
  const { isSmallMobile } = useResponsiveStore();

  return (
    <CardFloatingBar
      className="--docs--left-panel-collapse-button"
      $minWidth="0"
    >
      <Button
        size="small"
        style={{ minWidth: 0 }}
        onClick={() => togglePanel()}
        aria-label={ariaLabel}
        aria-expanded={isPanelOpen}
        color="neutral"
        variant="tertiary"
        icon={<LeftPanelIcon width={24} height={24} aria-hidden="true" />}
        data-testid="floating-bar-toggle-left-panel"
      >
        {!isSmallMobile && !!buttonTitle && (
          <FadeComponent isVisible={!!buttonTitle}>
            <Text
              $size="sm"
              $weight={700}
              $color="var(--c--contextuals--content--semantic--neutral--primary)"
              $display="unset"
              $ellipsis
            >
              {buttonTitle}
            </Text>
          </FadeComponent>
        )}
      </Button>
    </CardFloatingBar>
  );
};
