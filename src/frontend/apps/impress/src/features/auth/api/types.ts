/**
 * Represents user retrieved from the API.
 * @interface User
 * @property {string} id - The id of the user.
 * @property {string} email - The email of the user.
 * @property {string} name - The name of the user.
 * @property {string} language - The language of the user. e.g. 'en-us', 'fr-fr', 'de-de'.
 */
/**
 * Access to a document the current request grants, outside the accesses of
 * the document (e.g. from another application embedding it).
 */
export interface GrantedAccess {
  document: string;
  role: string;
}

export interface User {
  id: string;
  is_first_connection: boolean;
  granted_access?: GrantedAccess | null;
  email: string;
  full_name: string;
  short_name: string;
  language?: string;
}

export type UserLight = Pick<User, 'full_name' | 'short_name'>;
