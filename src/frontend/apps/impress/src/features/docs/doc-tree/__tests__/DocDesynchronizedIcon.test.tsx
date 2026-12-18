import { render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Doc, LinkReach, LinkRole } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

import {
  DocDesynchronizedIcon,
  useDesynchronizedLinkLabel,
} from '../components/DocDesynchronizedIcon';

const buildDoc = (link: Partial<Doc>) =>
  ({
    id: 'sub-doc',
    title: 'Sub doc',
    ancestors_link_reach: LinkReach.RESTRICTED,
    ancestors_link_role: undefined,
    computed_link_reach: LinkReach.RESTRICTED,
    computed_link_role: undefined,
    ...link,
  }) as Doc;

const label = (doc: Doc) =>
  renderHook(() => useDesynchronizedLinkLabel(doc), { wrapper: AppWrapper })
    .result.current;

describe('useDesynchronizedLinkLabel', () => {
  it('says nothing when the link is the one of the parent', () => {
    expect(
      label(
        buildDoc({
          ancestors_link_reach: LinkReach.PUBLIC,
          ancestors_link_role: LinkRole.READER,
          computed_link_reach: LinkReach.PUBLIC,
          computed_link_role: LinkRole.READER,
        }),
      ),
    ).toBeUndefined();
  });

  it('says nothing on a restricted doc, which cannot be narrower than its parent', () => {
    // The shape of a doc created offline: a role without a reach to apply to
    expect(label(buildDoc({ computed_link_role: LinkRole.READER }))).toBe(
      undefined,
    );
  });

  it('tells a public link', () => {
    expect(
      label(
        buildDoc({
          computed_link_reach: LinkReach.PUBLIC,
          computed_link_role: LinkRole.READER,
        }),
      ),
    ).toBe('Link sharing differs from the parent document: Public, Reading');
  });

  it('tells a link for connected users', () => {
    expect(
      label(
        buildDoc({
          computed_link_reach: LinkReach.AUTHENTICATED,
          computed_link_role: LinkRole.EDITOR,
        }),
      ),
    ).toBe('Link sharing differs from the parent document: Connected, Editing');
  });

  it('tells a link whose only difference is its role', () => {
    expect(
      label(
        buildDoc({
          ancestors_link_reach: LinkReach.PUBLIC,
          ancestors_link_role: LinkRole.READER,
          computed_link_reach: LinkReach.PUBLIC,
          computed_link_role: LinkRole.EDITOR,
        }),
      ),
    ).toBe('Link sharing differs from the parent document: Public, Editing');
  });
});

describe('DocDesynchronizedIcon', () => {
  it('is an image named after its label', () => {
    render(
      <DocDesynchronizedIcon
        doc={buildDoc({ computed_link_reach: LinkReach.PUBLIC })}
        label="Link sharing differs from the parent document: Public, Reading"
      />,
      { wrapper: AppWrapper },
    );

    expect(
      screen.getByRole('img', {
        name: 'Link sharing differs from the parent document: Public, Reading',
      }),
    ).toBeInTheDocument();
  });
});
