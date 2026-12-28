import { QueryClient } from '@tanstack/react-query';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it } from 'vitest';

import { KEY_DOC } from '@/docs/doc-management/api/useDoc';

import { resolveInterlinkTitles } from '../utils';

const CACHED_DOC_ID = '00000001-0000-4000-8000-000000000001';
const MISSING_DOC_ID = '00000002-0000-4000-8000-000000000002';
const FORBIDDEN_DOC_ID = '00000003-0000-4000-8000-000000000003';
const LABELLED_DOC_ID = '00000004-0000-4000-8000-000000000004';

const DOC_URL = (id: string) => `http://test.jest/api/v1.0/documents/${id}/`;

const paragraphLinkingTo = (...docIds: string[]) => [
  {
    id: 'paragraph',
    type: 'paragraph',
    props: {},
    content: docIds.map((docId) => ({
      type: 'interlinkingLinkInline',
      props: { docId, blockId: '', disabled: false, trigger: '/' },
    })),
    children: [],
  },
];

describe('resolveInterlinkTitles', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  it('reads the title of a cached doc without requesting it, even stale', async () => {
    queryClient.setQueryData(
      [KEY_DOC, { id: CACHED_DOC_ID }],
      { id: CACHED_DOC_ID, title: 'Meeting notes' },
      { updatedAt: 0 },
    );

    const titles = await resolveInterlinkTitles(
      paragraphLinkingTo(CACHED_DOC_ID),
      queryClient,
    );

    expect(titles.get(CACHED_DOC_ID)).toBe('Meeting notes');
    expect(fetchMock.callHistory.calls()).toHaveLength(0);
  });

  it('requests a doc missing from the cache, once, and caches it', async () => {
    fetchMock.route(DOC_URL(MISSING_DOC_ID), {
      id: MISSING_DOC_ID,
      title: 'Roadmap',
    });

    const titles = await resolveInterlinkTitles(
      paragraphLinkingTo(MISSING_DOC_ID, MISSING_DOC_ID),
      queryClient,
    );

    expect(titles.get(MISSING_DOC_ID)).toBe('Roadmap');
    expect(fetchMock.callHistory.calls(DOC_URL(MISSING_DOC_ID))).toHaveLength(
      1,
    );
    expect(
      queryClient.getQueryData([KEY_DOC, { id: MISSING_DOC_ID }]),
    ).toMatchObject({ title: 'Roadmap' });
  });

  it('falls back to the URL of a doc that cannot be fetched', async () => {
    fetchMock.route(DOC_URL(FORBIDDEN_DOC_ID), 403);

    const titles = await resolveInterlinkTitles(
      paragraphLinkingTo(FORBIDDEN_DOC_ID),
      queryClient,
    );

    expect(titles.get(FORBIDDEN_DOC_ID)).toBe(`/docs/${FORBIDDEN_DOC_ID}/`);
  });

  it('does not request the doc of a link with a label', async () => {
    const blocks = paragraphLinkingTo(LABELLED_DOC_ID);
    Object.assign(blocks[0].content[0].props, { label: 'see there' });

    const titles = await resolveInterlinkTitles(blocks, queryClient);

    expect(titles.has(LABELLED_DOC_ID)).toBe(false);
    expect(fetchMock.callHistory.calls()).toHaveLength(0);
  });

  it('does not request the doc of an id that is not a uuid', async () => {
    const titles = await resolveInterlinkTitles(
      paragraphLinkingTo('../users/me'),
      queryClient,
    );

    expect(titles.size).toBe(0);
    expect(fetchMock.callHistory.calls()).toHaveLength(0);
  });
});
