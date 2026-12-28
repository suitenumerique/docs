import { APIError } from './APIError';
import { baseApiUrl } from './config';
import { getCSRFToken } from './utils';

interface FetchAPIInit extends RequestInit {
  withoutContentType?: boolean;
}

const MAX_DECODING_PASSES = 3;

/**
 * Whether one path segment stays a plain segment once the browser, a proxy or
 * the backend has decoded it: never `.` or `..`, nor a hidden separator.
 */
const isSafeSegment = (segment: string) => {
  let decoded = segment;

  // Decoded several times so that a double-encoded dot is caught too
  for (
    let pass = 0;
    pass < MAX_DECODING_PASSES && decoded.includes('%');
    pass++
  ) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return false;
    }
  }

  return (
    decoded !== '.' &&
    decoded !== '..' &&
    !decoded.includes('/') &&
    !decoded.includes('\\')
  );
};

/**
 * Whether the path stays under the API prefix: it can hold untrusted ids (route
 * params, shared document), and a `..` would reach any path of the origin.
 */
export const isSafeApiPath = (input: string) => {
  const [path] = input.split(/[?#]/, 1);

  // The URL parser drops tabs and new lines, which would join a `.` and a `.`
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(path)) {
    return false;
  }

  return path.split('/').every(isSafeSegment);
};

export const fetchAPI = async (
  input: string,
  init?: FetchAPIInit,
  apiVersion = '1.0',
) => {
  if (!isSafeApiPath(input)) {
    throw new APIError('Invalid API path', { status: 400 });
  }

  const apiUrl = `${baseApiUrl(apiVersion)}${input}`;
  const csrfToken = getCSRFToken();

  const headers = {
    'Content-Type': 'application/json',
    ...init?.headers,
    ...(csrfToken && { 'X-CSRFToken': csrfToken }),
  };

  if (init?.withoutContentType) {
    delete headers?.['Content-Type' as keyof typeof headers];
  }

  return await fetch(apiUrl, {
    ...init,
    credentials: 'include',
    headers,
  });
};
