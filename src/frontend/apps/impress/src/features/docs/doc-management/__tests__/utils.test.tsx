import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { Doc, LinkReach, LinkRole, Role } from '../types';
import {
  base64ToBlocknoteXmlFragment,
  base64ToYDoc,
  getDocLinkReach,
  getDocLinkRole,
  getDocRole,
  getEmojiAndTitle,
} from '../utils';

vi.mock('yjs', () => {
  class MockDoc {
    getXmlFragment = vi.fn().mockReturnValue('mocked-xml-fragment');
  }

  return {
    Doc: MockDoc,
    applyUpdate: vi.fn(),
  };
});

describe('doc-management utils', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('base64ToYDoc', () => {
    it('should convert base64 string to Y.Doc', () => {
      const base64String = 'dGVzdA=='; // "test" in base64

      const result = base64ToYDoc(base64String);

      expect(result).toBeInstanceOf(Y.Doc);
      expect(Y.applyUpdate).toHaveBeenCalledWith(result, expect.any(Buffer));
    });

    it('should handle empty base64 string', () => {
      const base64String = '';

      const result = base64ToYDoc(base64String);

      expect(result).toBeInstanceOf(Y.Doc);
      expect(Y.applyUpdate).toHaveBeenCalledWith(result, expect.any(Buffer));
    });
  });

  describe('base64ToBlocknoteXmlFragment', () => {
    it('should convert base64 to Blocknote XML fragment', () => {
      const base64String = 'dGVzdA==';

      const result = base64ToBlocknoteXmlFragment(base64String);

      expect(Y.applyUpdate).toHaveBeenCalled();
      expect(result).toBe('mocked-xml-fragment');
    });
  });

  describe('getDocLinkReach', () => {
    it('should return computed_link_reach when available', () => {
      const doc = {
        computed_link_reach: LinkReach.PUBLIC,
        link_reach: LinkReach.RESTRICTED,
      } as any;

      const result = getDocLinkReach(doc);

      expect(result).toBe(LinkReach.PUBLIC);
    });

    it('should fallback to link_reach when computed_link_reach is not available', () => {
      const doc = {
        link_reach: LinkReach.AUTHENTICATED,
      } as any;

      const result = getDocLinkReach(doc);

      expect(result).toBe(LinkReach.AUTHENTICATED);
    });

    it('should handle undefined computed_link_reach', () => {
      const doc = {
        computed_link_reach: undefined,
        link_reach: LinkReach.RESTRICTED,
      } as any;

      const result = getDocLinkReach(doc);

      expect(result).toBe(LinkReach.RESTRICTED);
    });
  });

  describe('getDocLinkRole', () => {
    it('should return computed_link_role when available', () => {
      const doc = {
        computed_link_role: LinkRole.EDITOR,
        link_role: LinkRole.READER,
      } as any;

      const result = getDocLinkRole(doc);

      expect(result).toBe(LinkRole.EDITOR);
    });

    it('should fallback to link_role when computed_link_role is not available', () => {
      const doc = {
        link_role: LinkRole.READER,
      } as any;

      const result = getDocLinkRole(doc);

      expect(result).toBe(LinkRole.READER);
    });

    it('should handle undefined computed_link_role', () => {
      const doc = {
        computed_link_role: undefined,
        link_role: LinkRole.EDITOR,
      } as any;

      const result = getDocLinkRole(doc);

      expect(result).toBe(LinkRole.EDITOR);
    });
  });

  describe('getDocRole', () => {
    it.each([
      {
        name: 'the link role inherited from an ancestor',
        doc: {
          user_role: null,
          link_reach: LinkReach.RESTRICTED,
          computed_link_reach: LinkReach.AUTHENTICATED,
          link_role: LinkRole.READER,
          computed_link_role: LinkRole.EDITOR,
        },
        expected: Role.EDITOR,
      },
      {
        name: 'the user role when it is higher than the link role',
        doc: {
          user_role: Role.OWNER,
          link_reach: LinkReach.PUBLIC,
          computed_link_reach: LinkReach.PUBLIC,
          link_role: LinkRole.EDITOR,
          computed_link_role: LinkRole.EDITOR,
        },
        expected: Role.OWNER,
      },
      {
        name: 'the user role when the link is restricted',
        doc: {
          user_role: Role.READER,
          link_reach: LinkReach.RESTRICTED,
          computed_link_reach: LinkReach.RESTRICTED,
          link_role: LinkRole.EDITOR,
          computed_link_role: null,
        },
        expected: Role.READER,
      },
    ])('should return $name', ({ doc, expected }) => {
      expect(getDocRole(doc as unknown as Doc)).toBe(expected);
    });
  });

  describe('getEmojiAndTitle', () => {
    it('should extract emoji and title when emoji is present at the beginning', () => {
      const title = '🚀 My Awesome Document';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBe('🚀');
      expect(result.titleWithoutEmoji).toBe('My Awesome Document');
    });

    it('should handle complex emojis with modifiers', () => {
      const title = '👨‍💻 Developer Notes';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBe('👨‍💻');
      expect(result.titleWithoutEmoji).toBe('Developer Notes');
    });

    it('should handle emojis with skin tone modifiers', () => {
      const title = '👍 Great Work!';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBe('👍');
      expect(result.titleWithoutEmoji).toBe('Great Work!');
    });

    it('should return null emoji and full title when no emoji is present', () => {
      const title = 'Document Without Emoji';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBeNull();
      expect(result.titleWithoutEmoji).toBe('Document Without Emoji');
    });

    it('should handle empty title', () => {
      const title = '';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBeNull();
      expect(result.titleWithoutEmoji).toBe('');
    });

    it('should handle title with only emoji', () => {
      const title = '📝';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBe('📝');
      expect(result.titleWithoutEmoji).toBe('');
    });

    it('should handle title with emoji in the middle (should not extract)', () => {
      const title = 'My 📝 Document';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBeNull();
      expect(result.titleWithoutEmoji).toBe('My 📝 Document');
    });

    it('should handle title with multiple emojis at the beginning', () => {
      const title = '🚀📚 Project Documentation';

      const result = getEmojiAndTitle(title);

      expect(result.emoji).toBe('🚀');
      expect(result.titleWithoutEmoji).toBe('📚 Project Documentation');
    });
  });
});
