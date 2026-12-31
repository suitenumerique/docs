import {
  Button,
  Tooltip,
  VariantType,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import { announce } from '@react-aria/live-announcer';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { useEditorStore } from '@/docs/doc-editor/stores';
import MicSVG from '@/icons/mic.svg';

import { getDictationModel } from '../conf';
import { useDictation } from '../hooks/useDictation';

export const DictationButton = () => {
  const { t, i18n } = useTranslation();
  const { toast } = useToastProvider();
  const editor = useEditorStore((state) => state.editor);
  const { status, start, stop } = useDictation({
    editor,
    locale: i18n.resolvedLanguage,
    onError: (error) => {
      toast(
        error === 'microphone'
          ? t('Docs cannot use your microphone. Check your browser settings.', {
              description:
                'Error shown when the dictation cannot open the microphone',
            })
          : t('The dictation is not available, please try again later.', {
              description:
                'Error shown when the speech recognition of the dictation fails',
            }),
        VariantType.ERROR,
      );
    },
  });

  const listeningLabel = t('Listening, click to stop the dictation', {
    description:
      'Tooltip of the dictation button while the user is dictating, also announced to screen readers',
  });

  useEffect(() => {
    if (status === 'listening') {
      announce(listeningLabel, 'polite');
    }
  }, [status, listeningLabel]);

  if (!getDictationModel(i18n.resolvedLanguage)) {
    return null;
  }

  const isActive = status !== 'idle';
  const tooltips = {
    idle: t('Dictate text', {
      description: 'Tooltip of the button starting the dictation',
    }),
    loading: t('Preparing the dictation…', {
      description:
        'Tooltip of the dictation button while the speech recognition loads',
    }),
    listening: listeningLabel,
  };

  return (
    <Tooltip content={tooltips[status]} placement="top">
      <Button
        className="--docs--dictation-button"
        size="small"
        color={isActive ? 'error' : 'neutral'}
        variant={status === 'listening' ? 'primary' : 'tertiary'}
        aria-label={t('Dictation', {
          description:
            'Accessible name of the toggle button that turns the dictation on and off',
        })}
        aria-pressed={isActive}
        aria-busy={status === 'loading'}
        disabled={!editor}
        icon={<MicSVG width={20} height={20} aria-hidden="true" />}
        onClick={() => {
          if (isActive) {
            stop();
          } else {
            void start();
          }
        }}
      />
    </Tooltip>
  );
};
