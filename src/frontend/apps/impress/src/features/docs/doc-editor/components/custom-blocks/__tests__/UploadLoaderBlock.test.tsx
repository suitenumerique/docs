import { render, screen, waitFor } from '@testing-library/react';
import { ComponentType, act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { UploadLoaderBlock } from '../UploadLoaderBlock';

const { loopCheckDocMediaStatus, capturedRender } = vi.hoisted(() => ({
  loopCheckDocMediaStatus: vi.fn(),
  capturedRender: {
    current: undefined as ComponentType<Record<string, unknown>> | undefined,
  },
}));

vi.mock('../../../api', async () => ({
  getMediaCheckUrl: (
    await vi.importActual<typeof import('../../../api/checkDocMediaStatus')>(
      '../../../api/checkDocMediaStatus',
    )
  ).getMediaCheckUrl,
  loopCheckDocMediaStatus,
}));

vi.mock('@blocknote/react', async () => {
  const actual =
    await vi.importActual<typeof import('@blocknote/react')>(
      '@blocknote/react',
    );

  return {
    ...actual,
    createReactBlockSpec: (config: unknown, implementation: object) => {
      if (
        'render' in implementation &&
        typeof implementation.render === 'function'
      ) {
        capturedRender.current = implementation.render as ComponentType<
          Record<string, unknown>
        >;
      }

      return (
        actual.createReactBlockSpec as (
          blockConfig: unknown,
          blockImplementation: object,
        ) => ReturnType<typeof actual.createReactBlockSpec>
      )(config, implementation);
    },
  };
});

void UploadLoaderBlock;

const DOC_ID = '00000001-0000-4000-8000-000000000001';
const analyzeUrl = `http://test.jest/api/v1.0/documents/${DOC_ID}/media-check/?key=${DOC_ID}/attachments/photo.png`;

describe('UploadLoaderBlock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    loopCheckDocMediaStatus.mockResolvedValue({
      status: 'ready',
      file: '/media/doc/photo.png',
    });
  });

  it('restores the caption and alignment once the analysis is done', async () => {
    const updateBlock = vi.fn();
    const getBlock = vi.fn().mockReturnValue({
      id: 'loader',
      type: 'uploadLoader',
      props: { type: 'loading' },
    });
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            information: 'Analyzing file...',
            type: 'loading',
            blockUploadName: 'photo.png',
            blockUploadShowPreview: true,
            blockUploadType: 'image',
            blockUploadUrl: analyzeUrl,
            blockUploadCaption: 'Pont Neuf',
            blockUploadTextAlignment: 'center',
          },
          content: undefined,
          children: [],
        }}
        editor={{
          isEditable: true,
          updateBlock,
          getBlock,
        }}
      />,
      { wrapper: AppWrapper },
    );

    await waitFor(() => {
      expect(updateBlock).toHaveBeenCalledWith(
        'loader',
        expect.objectContaining({
          type: 'image',
          props: expect.objectContaining({
            caption: 'Pont Neuf',
            textAlignment: 'center',
          }),
        }),
      );
    });
  });

  it('preserves the column layout by using updateBlock instead of replaceBlocks', async () => {
    const updateBlock = vi.fn();
    const replaceBlocks = vi.fn();
    const getBlock = vi.fn().mockReturnValue({
      id: 'loader',
      type: 'uploadLoader',
      props: { type: 'loading' },
    });
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            information: 'Analyzing file...',
            type: 'loading',
            blockUploadName: 'photo.png',
            blockUploadShowPreview: true,
            blockUploadType: 'image',
            blockUploadUrl: analyzeUrl,
            blockUploadCaption: '',
            blockUploadTextAlignment: 'left',
          },
          content: undefined,
          children: [],
        }}
        editor={{
          isEditable: true,
          updateBlock,
          replaceBlocks,
          getBlock,
        }}
      />,
      { wrapper: AppWrapper },
    );

    await waitFor(() => {
      expect(updateBlock).toHaveBeenCalled();
    });

    expect(replaceBlocks).not.toHaveBeenCalled();
  });

  it('does not overwrite a block that a collaborator already converted', async () => {
    const updateBlock = vi.fn();
    // getBlock returns a non-uploadLoader block — simulating a collaborator
    // having already replaced the loader before our delayed callback fires
    const getBlock = vi.fn().mockReturnValue({
      id: 'loader',
      type: 'image',
      props: { url: 'https://docs.example/media/collaborator-upload.png' },
    });
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            information: 'Analyzing file...',
            type: 'loading',
            blockUploadName: 'photo.png',
            blockUploadShowPreview: true,
            blockUploadType: 'image',
            blockUploadUrl: analyzeUrl,
            blockUploadCaption: '',
            blockUploadTextAlignment: 'left',
          },
          content: undefined,
          children: [],
        }}
        editor={{
          isEditable: true,
          updateBlock,
          getBlock,
        }}
      />,
      { wrapper: AppWrapper },
    );

    // Wait long enough for the delayed callback to fire
    await waitFor(() => {
      expect(getBlock).toHaveBeenCalledWith('loader');
    });

    // updateBlock must not be called since the block was already converted
    expect(updateBlock).not.toHaveBeenCalled();
  });

  it('does not overwrite edits made to a converted block when the pending success timer fires', async () => {
    vi.useFakeTimers();
    loopCheckDocMediaStatus.mockResolvedValue({
      status: 'ready',
      file: '/media/doc/photo.png',
    });

    const updateBlock = vi.fn();
    // After the timer fires, the block has already been converted and edited by another collaborator
    const convertedBlock = {
      id: 'loader',
      type: 'image',
      props: {
        url: 'https://docs.example/media/collaborator-upload.png',
        caption: 'Edited caption',
        textAlignment: 'right',
      },
    };
    const getBlock = vi.fn().mockReturnValue(convertedBlock);
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            information: 'Analyzing file...',
            type: 'loading',
            blockUploadName: 'photo.png',
            blockUploadShowPreview: true,
            blockUploadType: 'image',
            blockUploadUrl: analyzeUrl,
            blockUploadCaption: 'Original caption',
            blockUploadTextAlignment: 'left',
          },
          content: undefined,
          children: [],
        }}
        editor={{
          isEditable: true,
          updateBlock,
          getBlock,
        }}
      />,
      { wrapper: AppWrapper },
    );

    // Flush the promise so the .then callback is queued
    await act(async () => {
      await Promise.resolve();
    });

    // Advance timers to fire the delayed callback
    act(() => {
      vi.runAllTimers();
    });

    // The guard must prevent updateBlock from clobbering the converted block's edits
    expect(updateBlock).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it('does not set the antivirus warning when the block was already converted by a collaborator', async () => {
    loopCheckDocMediaStatus.mockRejectedValue(new Error('antivirus'));

    const updateBlock = vi.fn();
    // Block was already converted before the error callback runs
    const getBlock = vi.fn().mockReturnValue({
      id: 'loader',
      type: 'image',
      props: { url: 'https://docs.example/media/collaborator-upload.png' },
    });
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            information: 'Analyzing file...',
            type: 'loading',
            blockUploadName: 'photo.png',
            blockUploadShowPreview: true,
            blockUploadType: 'image',
            blockUploadUrl: analyzeUrl,
            blockUploadCaption: '',
            blockUploadTextAlignment: 'left',
          },
          content: undefined,
          children: [],
        }}
        editor={{
          isEditable: true,
          updateBlock,
          getBlock,
        }}
      />,
      { wrapper: AppWrapper },
    );

    await waitFor(() => {
      expect(getBlock).toHaveBeenCalledWith('loader');
    });

    expect(updateBlock).not.toHaveBeenCalled();
  });

  it('polls the current API for an upload saved from another domain', () => {
    const Render = capturedRender.current!;

    render(
      <Render
        block={{
          id: 'loader',
          type: 'uploadLoader',
          props: {
            type: 'loading',
            blockUploadUrl: analyzeUrl.replace(
              'http://test.jest',
              'https://old-domain.example',
            ),
          },
          content: undefined,
          children: [],
        }}
        editor={{ isEditable: true, updateBlock: vi.fn(), getBlock: vi.fn() }}
      />,
      { wrapper: AppWrapper },
    );

    expect(loopCheckDocMediaStatus).toHaveBeenCalledWith(
      analyzeUrl,
      expect.any(AbortSignal),
    );
  });

  it.each([
    'http://test.jest/api/v1.0/users/me/?media-check',
    `http://test.jest/api/v1.0/documents/${DOC_ID}/media-check/%2e%2e/%2e%2e/users/me/?key=a`,
    'https://other.example/media-check/?key=a',
  ])(
    'shows a warning without polling nor updating the block for %s',
    (blockUploadUrl) => {
      const updateBlock = vi.fn();
      const Render = capturedRender.current!;

      render(
        <Render
          block={{
            id: 'loader',
            type: 'uploadLoader',
            props: {
              information: 'Analyzing file...',
              type: 'loading',
              blockUploadName: 'photo.png',
              blockUploadShowPreview: true,
              blockUploadType: 'image',
              blockUploadUrl,
              blockUploadCaption: '',
              blockUploadTextAlignment: 'left',
            },
            content: undefined,
            children: [],
          }}
          editor={{ isEditable: true, updateBlock, getBlock: vi.fn() }}
        />,
        { wrapper: AppWrapper },
      );

      expect(
        screen.getByText('The file could not be analyzed.'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Analyzing file...')).not.toBeInTheDocument();
      expect(loopCheckDocMediaStatus).not.toHaveBeenCalled();
      expect(updateBlock).not.toHaveBeenCalled();
    },
  );
});
