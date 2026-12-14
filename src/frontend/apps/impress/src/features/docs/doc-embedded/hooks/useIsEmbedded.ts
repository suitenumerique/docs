/**
 * Embedded mode hook.
 *
 * A request that grants an access to one document (``granted_access`` of the
 * current user, see the backend ``User.grant_access``) is about that document
 * only: another application shows it in its own
 * page. Docs then shows the document embedded, without its menus.
 */

import { useAuth } from '@/features/auth';

export const useIsEmbedded = (): boolean => {
  const { user } = useAuth();
  return !!user?.granted_access;
};
