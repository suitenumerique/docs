import { Modal, ModalSize } from '@gouvfr-lasuite/ui-components';
import { announce } from '@react-aria/live-announcer';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createGlobalStyle, css } from 'styled-components';
import { useDebouncedCallback } from 'use-debounce';

import { Box, ButtonCloseModal, HorizontalSeparator, Text } from '@/components';
import {
  QuickSearch,
  QuickSearchData,
  QuickSearchGroup,
} from '@/components/quick-search/';
import { useConfig } from '@/core';
import { Doc } from '@/docs/doc-management';
import { User } from '@/features/auth';
import { useResponsiveStore } from '@/stores';
import { isValidEmail } from '@/utils';

import {
  KEY_LIST_DOC_ACCESSES,
  KEY_LIST_DOC_ACCESS_REQUESTS,
  KEY_LIST_DOC_INVITATIONS,
  KEY_LIST_USER,
  useDocAccesses,
  useUsers,
} from '../api';

import { DocInheritedShareContent } from './DocInheritedShareContent';
import {
  ButtonAccessRequest,
  QuickSearchGroupAccessRequest,
} from './DocShareAccessRequest';
import { DocShareAddMemberList } from './DocShareAddMemberList';
import {
  DocShareModalInviteUserRow,
  QuickSearchGroupInvitation,
} from './DocShareInvitation';
import { QuickSearchGroupMember } from './DocShareMember';
import { DocShareModalFooter } from './DocShareModalFooter';

const ShareModalStyle = createGlobalStyle`
  .--docs--doc-share-modal [cmdk-item] {
    cursor: auto;
  }
  .c__modal__title {
    padding-bottom: 0 !important;
  }
`;

type Props = {
  doc: Doc;
  isRootDoc?: boolean;
  onClose: () => void;
};

export const DocShareModal = ({ doc, onClose, isRootDoc = true }: Props) => {
  const { t } = useTranslation();
  const selectedUsersRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const { data: config } = useConfig();
  const API_USERS_SEARCH_QUERY_MIN_LENGTH =
    config?.API_USERS_SEARCH_QUERY_MIN_LENGTH || 5;

  const { isLargeScreen } = useResponsiveStore();

  /**
   * The modal content height is calculated based on the viewport height.
   * The formula is:
   * 100dvh - 2em - 12px - 34px
   * - 34px is the height of the modal title in mobile
   * - 2em is the padding of the modal content
   * - 12px is the padding of the modal footer
   * - 690px is the height of the content in desktop
   * This ensures that the modal content is always visible and does not overflow.
   */
  const modalContentHeight = isLargeScreen
    ? 'min(690px, calc(100dvh - 2em - 12px - 34px))'
    : `calc(100dvh - 34px)`;
  const [selectedUsers, setSelectedUsers] = useState<User[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [inputValue, setInputValue] = useState('');

  const [listHeight, setListHeight] = useState<string>('400px');
  // People are only added to a root: inside a tree, access comes from the
  // ancestors or the link reach
  const canShare = doc.abilities.accesses_create;
  const canViewAccesses = doc.abilities.accesses_view;
  const showMemberSection = inputValue === '' && selectedUsers.length === 0;
  const showFooter = selectedUsers.length === 0 && !inputValue;

  const onSelect = (user: User) => {
    setSelectedUsers((prev) => [...prev, user]);
    setUserQuery('');
    setInputValue('');

    const userName = user.full_name || user.email;
    announce(
      t(
        '{{name}} added to invite list. Add more members or press Tab to select role and invite.',
        {
          description:
            'Screen reader announcement after adding a person to the invitees',
          name: userName,
        },
      ),
      'polite',
    );
  };

  const { data: membersQuery } = useDocAccesses({
    docId: doc.id,
  });

  const searchUsersQuery = useUsers(
    { query: userQuery, docId: doc.id },
    {
      enabled: userQuery?.length >= API_USERS_SEARCH_QUERY_MIN_LENGTH,
      queryKey: [KEY_LIST_USER, { query: userQuery }],
    },
  );

  const onFilter = useDebouncedCallback((str: string) => {
    setUserQuery(str);
  }, 300);

  const onRemoveUser = (row: User) => {
    setSelectedUsers((prevState) => {
      const index = prevState.findIndex((value) => value.id === row.id);
      if (index < 0) {
        return prevState;
      }
      const newArray = [...prevState];
      newArray.splice(index, 1);

      const userName = row.full_name || row.email;
      announce(
        t('{{name}} removed from invite list', {
          description:
            'Screen reader announcement after removing a person from the invitees',
          name: userName,
        }),
        'polite',
      );

      return newArray;
    });
  };

  const handleRef = (node: HTMLDivElement) => {
    const inputHeight = canShare ? 70 : 0;
    const marginTop = 11;
    const footerHeight = node?.clientHeight ?? 0;
    const selectedUsersHeight = selectedUsersRef.current?.clientHeight ?? 0;
    const height = `calc(${modalContentHeight} - ${footerHeight}px - ${selectedUsersHeight}px - ${inputHeight}px - ${marginTop}px)`;

    setListHeight(height);
  };

  const inheritedAccesses = useMemo(() => {
    return (
      membersQuery?.filter((access) => access.document.id !== doc.id) ?? []
    );
  }, [membersQuery, doc.id]);

  const showInheritedShareContent =
    inheritedAccesses.length > 0 && showMemberSection && !isRootDoc;

  // Invalidate relevant queries to ensure fresh data on modal open
  useEffect(() => {
    [
      KEY_LIST_DOC_INVITATIONS,
      KEY_LIST_DOC_ACCESS_REQUESTS,
      KEY_LIST_DOC_ACCESSES,
    ].forEach((key) => {
      void queryClient.invalidateQueries({
        queryKey: [key],
      });
    });
  }, [queryClient]);

  return (
    <>
      <Modal
        isOpen
        closeOnClickOutside
        data-testid="doc-share-modal"
        aria-label={t('Share the document', {
          description: 'Title and accessible name of the share dialog',
        })}
        size={isLargeScreen ? ModalSize.LARGE : ModalSize.FULL}
        aria-modal="true"
        onClose={onClose}
        title={
          <Box $direction="row" $justify="space-between" $align="center">
            <Text
              as="h1"
              id="doc-share-modal-title"
              $align="flex-start"
              $size="small"
              $weight="600"
              $margin="0"
            >
              {t('Share the document', {
                description: 'Title and accessible name of the share dialog',
              })}
            </Text>
            <ButtonCloseModal
              aria-label={t('Close the share modal', {
                description:
                  'Accessible name of the button closing the share dialog',
              })}
              onClick={onClose}
            />
          </Box>
        }
        hideCloseButton
      >
        <ShareModalStyle />
        <Box
          $height="auto"
          $maxHeight={canViewAccesses ? modalContentHeight : 'none'}
          $overflow="hidden"
          className="--docs--doc-share-modal noPadding "
          $justify="space-between"
        >
          <Box
            $flex={1}
            $css={css`
              [cmdk-list] {
                overflow-y: auto;
                height: ${listHeight};
              }
            `}
          >
            <Box ref={selectedUsersRef}>
              {canShare && selectedUsers.length > 0 && (
                <Box $padding={{ horizontal: 'base' }} $margin={{ top: '12x' }}>
                  <DocShareAddMemberList
                    doc={doc}
                    selectedUsers={selectedUsers}
                    onRemoveUser={onRemoveUser}
                    afterInvite={() => {
                      setUserQuery('');
                      setInputValue('');
                      setSelectedUsers([]);
                    }}
                  />
                </Box>
              )}
              {!canViewAccesses && (
                <HorizontalSeparator $margin={{ vertical: 'sm' }} />
              )}
            </Box>

            <Box data-testid="doc-share-quick-search">
              {!canViewAccesses && (
                <Box
                  $height={listHeight}
                  $align="center"
                  $justify="center"
                  $gap="1rem"
                >
                  <Text
                    $maxWidth="320px"
                    $textAlign="center"
                    $variation="secondary"
                    $size="sm"
                    as="p"
                  >
                    {t(
                      'You can view this document but need additional access to see its members or modify settings.',
                      {
                        description:
                          'Message in the share dialog for users with read-only access',
                      },
                    )}
                  </Text>
                  <ButtonAccessRequest
                    docId={doc.id}
                    variant="secondary"
                    size="small"
                  />
                </Box>
              )}
              {canViewAccesses && (
                <QuickSearch
                  label={t('Add people by name or email', {
                    description:
                      'Accessible label of the field used to search for people to share a document with',
                  })}
                  onFilter={(str) => {
                    setInputValue(str);
                    onFilter(str);
                  }}
                  inputValue={inputValue}
                  showInput={canShare}
                  loading={searchUsersQuery.isLoading}
                  placeholder={t('Type a name or email', {
                    description:
                      'Placeholder of the field searching users to invite',
                  })}
                >
                  {showInheritedShareContent && (
                    <DocInheritedShareContent
                      rawAccesses={
                        membersQuery?.filter(
                          (access) => access.document.id !== doc.id,
                        ) ?? []
                      }
                    />
                  )}
                  {showMemberSection && isRootDoc && (
                    <Box $padding={{ top: 'base' }}>
                      <QuickSearchGroupAccessRequest doc={doc} />
                      <QuickSearchGroupInvitation doc={doc} />
                      <QuickSearchGroupMember doc={doc} />
                    </Box>
                  )}

                  {!showMemberSection && canShare && (
                    <QuickSearchInviteInputSection
                      searchUsersRawData={searchUsersQuery.data}
                      onSelect={onSelect}
                      userQuery={userQuery}
                      minLength={API_USERS_SEARCH_QUERY_MIN_LENGTH}
                    />
                  )}
                </QuickSearch>
              )}
            </Box>
          </Box>

          <Box ref={handleRef}>
            {showFooter && <DocShareModalFooter doc={doc} onClose={onClose} />}
          </Box>
        </Box>
      </Modal>
    </>
  );
};

interface QuickSearchInviteInputSectionProps {
  onSelect: (usr: User) => void;
  searchUsersRawData: User[] | undefined;
  userQuery: string;
  minLength: number;
}

const QuickSearchInviteInputSection = ({
  onSelect,
  searchUsersRawData,
  userQuery,
  minLength,
}: QuickSearchInviteInputSectionProps) => {
  const { t } = useTranslation();
  const hint = useMemo(() => {
    if (userQuery.length < minLength) {
      return t('Type at least {{minLength}} characters to display user names', {
        description: 'Hint shown before the user search starts',
        minLength,
      });
    }
    if (isValidEmail(userQuery)) {
      return t('Choose the email', {
        description: 'Hint to pick the typed email address as invitee',
      });
    }
    if (!searchUsersRawData?.length) {
      return t('No results. Type a full email address to invite someone.', {
        description: 'Message when the user search has no result',
      });
    }

    return t('Choose a user', {
      description: 'Hint to pick a user in the search results',
    });
  }, [minLength, searchUsersRawData?.length, t, userQuery]);

  useEffect(() => {
    announce(hint, 'polite');
  }, [hint]);

  const searchUserData: QuickSearchData<User> = useMemo(() => {
    const users = searchUsersRawData || [];
    const isEmail = isValidEmail(userQuery);
    const newUser: User = {
      id: userQuery,
      full_name: '',
      email: userQuery,
      short_name: '',
      language: '',
      is_first_connection: false,
    };

    const hasEmailInUsers = users.some(
      (user) => user.email.toLowerCase() === userQuery.toLowerCase(),
    );

    return {
      groupName: hint,
      elements: users,
      endActions:
        isEmail && !hasEmailInUsers
          ? [
              {
                content: <DocShareModalInviteUserRow user={newUser} />,
                onSelect: () => void onSelect(newUser),
              },
            ]
          : undefined,
    };
  }, [searchUsersRawData, userQuery, hint, onSelect]);

  return (
    <Box
      aria-label={t('List search user result card', {
        description: 'Accessible name of the list of user search results',
      })}
      $padding={{ horizontal: 'base', bottom: '3xs', top: 'base' }}
    >
      <QuickSearchGroup
        group={searchUserData}
        onSelect={onSelect}
        renderElement={(user) => <DocShareModalInviteUserRow user={user} />}
      />
    </Box>
  );
};
