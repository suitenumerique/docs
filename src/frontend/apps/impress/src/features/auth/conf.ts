import { baseApiUrl } from '@/api';

export const HOME_URL = '/home/';
export const ACCESS_REFUSED_URL = '/403';
export const AUTH_ERROR_CANNOT_ACCESS = 'user_cannot_access_app';
export const LOGIN_REFUSED_SESSION_STORAGE = 'docs-login-refused';
export const LOGIN_URL = `${baseApiUrl()}authenticate/`;
export const LOGOUT_URL = `${baseApiUrl()}logout/`;
export const PATH_AUTH_SESSION_STORAGE = 'docs-path-auth';
export const SILENT_LOGIN_RETRY = 'silent-login-retry';
