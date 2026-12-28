import {
  BlockConfig,
  BlockNoDefaults,
  BlockNoteEditor,
  InlineContentSchema,
  StyleSchema,
} from '@blocknote/core';
import { createReactBlockSpec } from '@blocknote/react';
import { announce } from '@react-aria/live-announcer';
import { t } from 'i18next';
import { useEffect } from 'react';

import { Box, Icon, Text } from '@/components';
import { useMediaUrl } from '@/core';

import { getMediaCheckUrl, loopCheckDocMediaStatus } from '../../api';
import Loader from '../../assets/loader.svg';
import Warning from '../../assets/warning.svg';

type UploadLoaderPropSchema = {
  readonly information: { readonly default: '' };
  readonly type: {
    readonly default: 'loading';
    readonly values: readonly ['loading', 'warning'];
  };
  readonly blockUploadName: { readonly default: '' };
  readonly blockUploadShowPreview: { readonly default: true };
  readonly blockUploadType: {
    readonly default: '';
  };
  readonly blockUploadUrl: { readonly default: '' };
  readonly blockUploadCaption: { readonly default: '' };
  readonly blockUploadTextAlignment: {
    readonly default: 'left';
    readonly values: readonly ['left', 'center', 'right', 'justify'];
  };
};

type UploadLoaderBlockConfig = BlockConfig<
  'uploadLoader',
  UploadLoaderPropSchema,
  'none'
>;

type UploadLoaderBlockType = BlockNoDefaults<
  Record<'uploadLoader', UploadLoaderBlockConfig>,
  InlineContentSchema,
  StyleSchema
>;

type UploadLoaderEditor = BlockNoteEditor<
  Record<'uploadLoader', UploadLoaderBlockConfig>,
  InlineContentSchema,
  StyleSchema
>;

interface UploadLoaderBlockComponentProps {
  block: UploadLoaderBlockType;
  editor: UploadLoaderEditor;
}

const UploadLoaderBlockComponent = ({
  block,
  editor,
}: UploadLoaderBlockComponentProps) => {
  const mediaUrl = useMediaUrl();
  const isEditable = editor.isEditable;
  const isLoading = block.props.type === 'loading';
  const url = getMediaCheckUrl(block.props.blockUploadUrl);
  // Only shown, never written in the document: nothing will end this loading
  const isInvalid = isLoading && !!block.props.blockUploadUrl && !url;

  useEffect(() => {
    if (!url || !isLoading || !isEditable) {
      return;
    }

    const controller = new AbortController();

    loopCheckDocMediaStatus(url, controller.signal)
      .then((response) => {
        // Add random delay to reduce collision probability during collaboration
        const randomDelay = Math.random() * 800;
        setTimeout(() => {
          // Replace the loading block with the resource block (image, audio, video, pdf ...)
          try {
            // Guard: skip the write if the block has already been updated by a collaborator
            const currentBlock = editor.getBlock(block.id);
            if (
              !currentBlock ||
              currentBlock.type !== 'uploadLoader' ||
              currentBlock.props.type !== 'loading'
            ) {
              return;
            }

            editor.updateBlock(block.id, {
              type: block.props.blockUploadType,
              props: {
                url: `${mediaUrl}${response.file}`,
                showPreview: block.props.blockUploadShowPreview,
                name: block.props.blockUploadName,
                caption: block.props.blockUploadCaption,
                backgroundColor: 'default',
                textAlignment: block.props.blockUploadTextAlignment,
              },
            } as never);
          } catch {
            /* During collaboration, another user might have updated the block */
          }
        }, randomDelay);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        console.error('Error analyzing file:', error);

        const information = t(
          'The antivirus has detected an anomaly in your file.',
        );

        try {
          // Guard: skip the write if the block has already been updated by a collaborator
          const currentBlock = editor.getBlock(block.id);
          if (
            !currentBlock ||
            currentBlock.type !== 'uploadLoader' ||
            currentBlock.props.type !== 'loading'
          ) {
            return;
          }

          editor.updateBlock(block.id, {
            type: 'uploadLoader',
            props: {
              type: 'warning',
              information,
            },
          });
          announce(information, 'assertive');
        } catch {
          /* During collaboration, another user might have updated the block */
        }
      });

    return () => {
      controller.abort();
    };
  }, [block, editor, mediaUrl, isEditable, isLoading, url]);

  return (
    <Box
      className="bn-visual-media-wrapper"
      $direction="row"
      $gap="xs"
      $withThemeBG
      $border="none"
      $radius="var(--c--globals--spacings--st)"
      $theme="neutral"
      $scope="semantic"
      $variation="tertiary"
      $width="100%"
      $padding="xs"
    >
      {block.props.type === 'warning' || isInvalid ? (
        <Warning />
      ) : (
        <Icon
          $theme="neutral"
          $layer="border"
          icon={<Loader style={{ animation: 'spin 1.5s linear infinite' }} />}
        />
      )}
      <Text $variation="tertiary" $weight={500}>
        {isInvalid
          ? t('The file could not be analyzed.', {
              description:
                'Shown in place of an uploaded file whose analysis cannot complete',
            })
          : block.props.information}
      </Text>
    </Box>
  );
};

export const UploadLoaderBlock = createReactBlockSpec(
  {
    type: 'uploadLoader',
    propSchema: {
      information: { default: '' },
      type: {
        default: 'loading',
        values: ['loading', 'warning'],
      },
      blockUploadName: { default: '' },
      blockUploadShowPreview: { default: true },
      blockUploadType: {
        default: '',
      },
      blockUploadUrl: { default: '' },
      blockUploadCaption: { default: '' },
      blockUploadTextAlignment: {
        default: 'left',
        values: ['left', 'center', 'right', 'justify'],
      },
    },
    content: 'none',
  },
  {
    render: (props) => <UploadLoaderBlockComponent {...props} />,
  },
);
