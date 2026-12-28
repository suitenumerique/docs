const SAFE_RELATIVE_PATH = /^\/(?!\/)[\w\-.~%!$&'()*+,;=:@/?#[\]]*$/;

export function isSafeRelativePath(path: string): boolean {
  if (!SAFE_RELATIVE_PATH.test(path)) {
    return false;
  }

  try {
    return (
      new URL(path, window.location.origin).origin === window.location.origin
    );
  } catch {
    return false;
  }
}

// A `..` segment, dots and separators possibly percent-encoded
const DOT_DOT_SEGMENT =
  /(?:^(?:https?:)?|[/\\]|%2f|%5c)(?:\.|%2e){2}(?:$|[/\\]|%2f|%5c)/i;

// What the URL parser drops: tabs and new lines, controls and spaces around
// eslint-disable-next-line no-control-regex
const DROPPED_CHARS = /^[\u0000-\u0020]+|[\u0000-\u0020]+$|[\t\n\r]/g;

export function isSafeUrl(url: string): boolean {
  try {
    // Parse the URL with a base to support relative URLs
    const parsed = new URL(url, window.location.origin);

    // List of allowed protocols
    const allowedProtocols = ['http:', 'https:'];

    // Check protocol
    if (!allowedProtocols.includes(parsed.protocol)) {
      return false;
    }

    // Check for dangerous characters in the pathname
    const dangerousChars = ['<', '>', '"', "'", '(', ')', ';', '=', '{', '}'];
    if (dangerousChars.some((char) => parsed.pathname.includes(char))) {
      return false;
    }

    // Check URL length (protection against buffer overflow attacks)
    if (url.length > 2000) {
      return false;
    }

    // Check for malicious encodings
    if (url.includes('%00') || url.includes('\\0')) {
      return false;
    }

    // Check for XSS injection attempts
    const xssPatterns = [
      '<script',
      'javascript:',
      'data:',
      'vbscript:',
      'expression(',
    ];
    if (xssPatterns.some((pattern) => url.toLowerCase().includes(pattern))) {
      return false;
    }

    // Check for directory traversal attempts in the raw path, as `parsed` has
    // already resolved them
    const [rawPath] = url.replace(DROPPED_CHARS, '').split(/[?#]/, 1);
    return !DOT_DOT_SEGMENT.test(rawPath);
  } catch {
    return false;
  }
}

export const isSameOrigin = (url: string) => {
  try {
    return (
      new URL(url, window.location.origin).origin === window.location.origin
    );
  } catch {
    return false;
  }
};

export const isLocalDevOrigin = (url: string) => {
  try {
    const parsed = new URL(url, window.location.origin);
    return (
      window.location.hostname === 'localhost' &&
      parsed.hostname === 'localhost' &&
      parsed.protocol === window.location.protocol
    );
  } catch {
    return false;
  }
};

export const isDataUrl = (url: string) => {
  try {
    return new URL(url, window.location.origin).protocol === 'data:';
  } catch {
    return false;
  }
};
