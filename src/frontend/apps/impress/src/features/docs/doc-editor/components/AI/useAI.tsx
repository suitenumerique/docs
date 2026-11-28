import { AIExtension } from '@blocknote/xl-ai';
import { DefaultChatTransport } from 'ai';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { fetchAPI } from '@/api';
import { useConfig } from '@/core';
import { Doc } from '@/docs/doc-management';

export const useAI = (docId: Doc['id'], aiAllowed: boolean) => {
  const { t } = useTranslation();
  const conf = useConfig().data;
  const botColor = conf?.AI_BOT?.color;
  // The backend sends no default name, the config must not depend on the language
  const botName =
    conf?.AI_BOT?.name ||
    t('Docs AI', {
      description: 'Name shown on the cursor of the AI while it writes',
    });

  return useMemo(() => {
    if (!aiAllowed) {
      return null;
    }

    const extension = AIExtension({
      transport: new DefaultChatTransport({
        fetch: (input, init) => {
          // Create a new headers object without the Authorization header
          const headers = new Headers(init?.headers);
          headers.delete('Authorization');

          return fetchAPI(`documents/${docId}/ai-proxy/`, {
            ...init,
            headers,
          });
        },
      }),
      agentCursor: botColor ? { name: botName, color: botColor } : undefined,
    });

    return extension;
  }, [botName, botColor, docId, aiAllowed]);
};
