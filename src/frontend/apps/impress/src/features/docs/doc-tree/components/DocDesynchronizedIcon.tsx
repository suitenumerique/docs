import { Tooltip } from '@gouvfr-lasuite/ui-components';
import { useTranslation } from 'react-i18next';

import { Text } from '@/components';
import {
  Doc,
  LinkReach,
  getDocLinkReach,
  getDocLinkRole,
  useDocUtils,
} from '@/docs/doc-management';
import { useTranslatedShareSettings } from '@/docs/doc-share/hooks/useTranslatedShareSettings';
import PublicSVG from '@/icons/public.svg';
import ConnectedSVG from '@/icons/vpn_lock.svg';

/**
 * What the icon of a sub-doc whose link sharing differs from its parent says,
 * or `undefined` when nothing differs and no icon is shown.
 */
export const useDesynchronizedLinkLabel = (doc: Doc) => {
  const { t } = useTranslation();
  const { isDesynchronized } = useDocUtils(doc);
  const { linkReachTranslations, linkModeTranslations } =
    useTranslatedShareSettings();

  const reach = getDocLinkReach(doc);
  const role = getDocLinkRole(doc);
  // A sub-doc can't be narrower than its parent: a restricted one never differs
  if (!isDesynchronized || reach === LinkReach.RESTRICTED || !role) {
    return undefined;
  }

  return t(
    'Link sharing differs from the parent document: {{reach}}, {{role}}',
    {
      description:
        'Tooltip and accessible name of the icon shown in the tree next to a sub-doc whose link sharing differs from its parent',
      reach: linkReachTranslations[reach],
      role: linkModeTranslations[role],
    },
  );
};

interface DocDesynchronizedIconProps {
  doc: Doc;
  /** From `useDesynchronizedLinkLabel` */
  label: string;
}

/**
 * Shown in the tree next to a sub-doc whose link sharing differs from its
 * parent: a globe when the link is public, a locked one when it is for
 * connected users.
 */
export const DocDesynchronizedIcon = ({
  doc,
  label,
}: DocDesynchronizedIconProps) => {
  const Icon =
    getDocLinkReach(doc) === LinkReach.PUBLIC ? PublicSVG : ConnectedSVG;

  return (
    <Tooltip content={label} placement="bottom">
      <Text role="img" aria-label={label} $theme="brand">
        <Icon width={16} height={16} aria-hidden="true" />
      </Text>
    </Tooltip>
  );
};
