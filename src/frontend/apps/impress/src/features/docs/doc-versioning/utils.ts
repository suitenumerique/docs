import { type VersionSnapshot } from '@blocknote/core/extensions';

import { parseVersionId } from './api/createDocsVersionStorage';

const CHANGE = '[data-user-ids]';
const MEDIA = 'img, video, audio, iframe, canvas';

const showsSomething = (change: Element) =>
  !!change.textContent?.trim() || !!change.querySelector(MEDIA);

const hasBox = (element: Element) => {
  const { width, height } = element.getBoundingClientRect();
  return width > 0 || height > 0;
};

/**
 * The first change of a comparison that shows something: a text or a media
 * added or removed, else a block whose attributes changed. Not BlockNote's
 * pick, the first change of any kind, which is often an empty paragraph added
 * or an attribute written again with the same value: the scroll went there,
 * away from the text edited.
 */
export const findFirstVisibleChange = (root: Element) => {
  const changes = [...root.querySelectorAll(CHANGE)].filter(showsSomething);

  return (
    changes.find(
      (change) => change.getAttribute('data-type') !== 'attributes',
    ) ?? changes[0]
  );
};

/** Centres the first change that shows something, if any. */
export const scrollToFirstVisibleChange = (root: Element | undefined) => {
  const change = root && findFirstVisibleChange(root);
  if (!root || !change) {
    return;
  }

  // The marks are `display: contents`, and a change hidden in a folded toggle
  // has no box either: the closest block shown is scrolled to.
  let target: Element | null =
    change.closest('.bn-block-content') ??
    change.querySelector('.bn-block-content') ??
    change;
  while (target && target !== root && !hasBox(target)) {
    target = target.parentElement;
  }
  if (!target || target === root) {
    return;
  }

  const reducedMotion =
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  target.scrollIntoView({
    block: 'center',
    behavior: reducedMotion ? 'auto' : 'smooth',
  });
};

/** The ids a version is attributed to. */
export const getAuthorIds = (snapshot: VersionSnapshot) =>
  Array.isArray(snapshot.by) ? snapshot.by : snapshot.by ? [snapshot.by] : [];

/**
 * The window of history (unix milliseconds) covering the versions attributed
 * to any of `userIds`, undefined when none is.
 */
export const getAuthorsWindow = (
  versions: VersionSnapshot[],
  userIds: string[],
) => {
  const ranges = versions
    .filter((version) =>
      getAuthorIds(version).some((id) => userIds.includes(id)),
    )
    .map((version) => parseVersionId(version.id));

  if (!ranges.length) {
    return undefined;
  }

  return {
    from: Math.min(...ranges.map(({ from }) => from)),
    to: Math.max(...ranges.map(({ to }) => to)),
  };
};
