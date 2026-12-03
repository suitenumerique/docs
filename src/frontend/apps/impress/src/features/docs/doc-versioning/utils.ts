import { type VersionSnapshot } from '@blocknote/core/extensions';

import { parseVersionId } from './api/createDocsVersionStorage';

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
