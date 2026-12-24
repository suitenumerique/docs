import { User } from '@/features/auth';

export interface Access {
  id: string;
  max_ancestors_role: Role;
  role: Role;
  max_role: Role;
  team: string;
  user: User;
  document: {
    id: string;
    path: string;
    depth: number;
  };
  abilities: {
    destroy: boolean;
    partial_update: boolean;
    retrieve: boolean;
    set_role_to: Role[];
    update: boolean;
  };
}

export enum Role {
  READER = 'reader',
  EDITOR = 'editor',
  ADMIN = 'administrator',
  OWNER = 'owner',
}

export const RoleImportance = {
  [Role.READER]: 1,
  [Role.EDITOR]: 2,
  [Role.ADMIN]: 3,
  [Role.OWNER]: 4,
};

export enum LinkReach {
  RESTRICTED = 'restricted',
  AUTHENTICATED = 'authenticated',
  PUBLIC = 'public',
}

export enum LinkRole {
  READER = 'reader',
  EDITOR = 'editor',
}

export type Base64 = string;

export interface Doc {
  id: string;
  title?: string;
  children?: Doc[];
  childrenCount?: number;
  created_at: string;
  creator: string;
  deleted_at: string | null;
  depth: number;
  path: string;
  is_favorite: boolean;
  link_reach: LinkReach;
  link_role?: LinkRole;
  nb_accesses_direct: number;
  nb_accesses_ancestors: number;
  computed_link_reach: LinkReach;
  computed_link_role?: LinkRole;
  ancestors_link_reach: LinkReach;
  ancestors_link_role?: LinkRole;
  numchild: number;
  // Only in the lists: the latest update of the document or of a descendant
  subtree_updated_at?: string;
  updated_at: string;
  user_role: Role;
  abilities: {
    accesses_create: boolean;
    accesses_manage: boolean;
    accesses_view: boolean;
    ai_proxy: boolean;
    ai_transform: boolean;
    ai_translate: boolean;
    attachment_upload: boolean;
    children_create: boolean;
    children_list: boolean;
    collaboration_auth: boolean;
    comment: boolean;
    content_patch: boolean;
    content_retrieve: boolean;
    destroy: boolean;
    duplicate: boolean;
    favorite: boolean;
    formatted_content: boolean;
    invite_owner: boolean;
    leave: boolean;
    link_configuration: boolean;
    link_select_options: LinkSelectOption;
    media_auth: boolean;
    mention: boolean;
    move: boolean;
    move_to_another_tree: boolean;
    partial_update: boolean;
    restore: boolean;
    retrieve: boolean;
    search: boolean;
    update: boolean;
    versions_list: boolean;
  };
}

export interface LinkSelectOption {
  public?: LinkRole[];
  authenticated?: LinkRole[];
  restricted?: LinkRole[];
}

export enum DocDefaultFilter {
  ALL_DOCS = 'all_docs',
  MY_DOCS = 'my_docs',
  SHARED_WITH_ME = 'shared_with_me',
  STARRED = 'starred',
  TRASHBIN = 'trashbin',
}

export type DocsOrdering =
  | 'title'
  | 'created_at'
  | '-created_at'
  | 'subtree_updated_at'
  | '-subtree_updated_at'
  | '-title'
  | undefined;

export interface AccessRequest {
  id: string;
  document: string;
  user: User;
  role: Role;
  created_at: string;
  abilities: {
    destroy: boolean;
    update: boolean;
    partial_update: boolean;
    retrieve: boolean;
    accept: boolean;
    set_role_to: Role[];
  };
}
