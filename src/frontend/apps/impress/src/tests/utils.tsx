import {
  ContextMenuProvider,
  CunninghamProvider,
  TreeProvider,
} from '@gouvfr-lasuite/ui-components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PropsWithChildren, useState } from 'react';

import '@/i18n/initI18n';

export const AppWrapper = ({ children }: PropsWithChildren) => {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
          },
        },
      }),
  );

  return (
    <CunninghamProvider theme="default">
      <ContextMenuProvider>
        <TreeProvider initialTreeData={[]}>
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        </TreeProvider>
      </ContextMenuProvider>
    </CunninghamProvider>
  );
};
