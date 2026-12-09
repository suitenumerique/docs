import { createGlobalStyle } from 'styled-components';

export const DocsEditorStyle = createGlobalStyle`
  .bn-container {
    height: 100%;
  }
  /**
  * Token Blocknote
  */
  .bn-root[data-color-scheme] {
    --bn-colors-editor-text: var(
      --c--contextuals--content--semantic--neutral--primary
    );
    --bn-colors-side-menu: var(
      --c--contextuals--content--semantic--neutral--tertiary
    );
    --bn-font-family: var(
      --c--globals--font--families--base,
      'Inter Variable',
      'SF Pro Display',
      -apple-system,
      BlinkMacSystemFont,
      'Open Sans',
      'Segoe UI',
      'Roboto',
      'Oxygen',
      'Ubuntu',
      'Cantarell',
      'Fira Sans',
      'Droid Sans',
      'Helvetica Neue',
      sans-serif
    );
  }
  /**
  * BlockNote dark scheme mapped on the dark tokens of the theme, so that the
  * editor and its menus match the rest of the interface.
  */
  .bn-root.bn-mantine[data-color-scheme='dark'] {
    --bn-colors-editor-background: var(
      --c--contextuals--background--surface--primary
    );
    --bn-colors-menu-text: var(
      --c--contextuals--content--semantic--neutral--primary
    );
    --bn-colors-menu-background: var(
      --c--contextuals--background--surface--primary
    );
    --bn-colors-tooltip-text: var(
      --c--contextuals--content--semantic--neutral--primary
    );
    --bn-colors-tooltip-background: var(
      --c--contextuals--background--semantic--neutral--secondary
    );
    --bn-colors-hovered-text: var(
      --c--contextuals--content--semantic--neutral--primary
    );
    --bn-colors-hovered-background: var(
      --c--contextuals--background--semantic--overlay--primary-hover
    );
    --bn-colors-selected-text: var(
      --c--contextuals--content--semantic--neutral--primary
    );
    --bn-colors-selected-background: var(
      --c--contextuals--background--semantic--neutral--secondary
    );
    --bn-colors-disabled-text: var(
      --c--contextuals--content--semantic--disabled--primary
    );
    --bn-colors-disabled-background: var(
      --c--contextuals--background--semantic--disabled--secondary
    );
    --bn-colors-shadow: var(--c--globals--colors--black-500);
    --bn-colors-border: var(--c--contextuals--border--surface--primary);
    /* Multiply would darken the text over the highlights */
    --docs--highlight-blend-mode: normal;
  }
  .bn-root .mantine-Chip-label {
    --chip-color: var(--c--contextuals--content--semantic--brand--tertiary);
    --mantine-primary-color-filled-hover: var(--c--contextuals--content--semantic--brand--tertiary);
  }

  .bn-root {
    .bn-editor {
      height: 100%;
    }

    .bn-default-styles {
      font-family: var(--bn-font-family);
    }

    &.bn-mantine .bn-suggestion-menu-item-small {
      min-height: auto;
    }
    .mantine-Menu-itemLabel,
    .mantine-Button-label {
      font-family: var(--c--components--button--font-family);
    }

    /**
    * To fix a visual bug with multi-column blocks
    * The first block in a multi-column layout had a negative margin
    * by default, causing layout issues. This rule resets the margin.
    * Still present in BlockNote 0.57.0
    * TODO: Check if Blocknote updates this behavior in future versions
    * and if yes, remove this rule.
    */
    .bn-block-outer[data-prev-depth-change] {
        margin-left: 0;
    }

    /**
    * Ensure long placeholder text is truncated with ellipsis
    */
    .bn-block-content[data-is-empty-and-focused][data-content-type='paragraph']:has(.ProseMirror-trailingBreak:only-child)::after {
      text-overflow: ellipsis;
      white-space: nowrap;
      overflow: hidden;
      width: inherit;
      height: inherit;
      font-style: normal;
    }
    .bn-block-content[data-is-empty-and-focused][data-content-type='paragraph']
      .bn-inline-content:has(> .ProseMirror-trailingBreak:only-child) {
      position: relative;
    }

    /**
    * Ensure images with unsafe URLs are not interactive
    */
    img.bn-visual-media[src*='-unsafe'] {
      pointer-events: none;
    }

    /**
     * Read-only and presentation mode: visually hide the source popup of math
     * and diagram blocks. BlockNote opens it from the selection even when the
     * editor is not editable, so this only hides it and does not prevent it.
     * TODO: remove once BlockNote ignores the selection when the editor is not
     * editable, https://github.com/TypeCellOS/BlockNote/issues/3291
     */
    .bn-editor:not([contenteditable='true']) .bn-source-block-popup {
      display: none;
    }

    /**
    * Collaboration cursor styles
    */
    .collaboration-cursor-custom__base {
      position: relative;
    }
    .collaboration-cursor-custom__caret {
      position: absolute;
      height: 100%;
      width: 2px;
      bottom: 4%;
      left: -1px;
    }
    .collaboration-cursor-custom__label {
      /* The label background is the light color of the user */
      color: var(--c--globals--colors--gray-1000);
      font-size: 12px;
      font-weight: 600;
      -webkit-user-select: none;
      -moz-user-select: none;
      user-select: none;
      position: absolute;
      top: -17px;
      left: 0px;
      padding: 0px 6px;
      border-radius: 0px;
      white-space: nowrap;
      transition: clip-path 0.3s ease-in-out;
      border-radius: 4px 4px 4px 0;
      box-shadow: inset -2px 2px 6px #ffffff00;
      clip-path: polygon(0 85%, 4% 85%, 4% 100%, 0% 100%);
    }
    .collaboration-cursor-custom__base[data-active]
      .collaboration-cursor-custom__label {
      pointer-events: none;
      box-shadow: inset -2px 2px 6px #ffffff88;
      clip-path: polygon(0 0, 100% 0%, 100% 100%, 0% 100%);
    }

    /**
    * Side menu
    */
    .bn-side-menu .mantine-UnstyledButton-root svg {
      color: var(
        --c--contextuals--content--semantic--neutral--tertiary
      ) !important;
    }

    /**
    * Callout, Paragraph and Heading blocks
    */
    .bn-block {
      border-radius: var(--c--globals--spacings--3xs);
    }
    .bn-block-outer {
      border-radius: var(--c--globals--spacings--3xs);
      /* Ensure there is space at the top when scrolling to this block */
      scroll-margin-top: 50px;
    }
    .bn-block > .bn-block-content[data-background-color] {
      padding: var(--c--globals--spacings--3xs) var(--c--globals--spacings--3xs);
      border-radius: var(--c--globals--spacings--3xs);
    }
    .bn-block-content[data-content-type='checkListItem'][data-checked='true']
      .bn-inline-content {
      text-decoration: none;
      color: var(--c--contextuals--content--semantic--neutral--tertiary);
    }
    a {
      color: var(--c--contextuals--content--semantic--neutral--secondary);
      cursor: pointer;
    }
    .bn-block-group
      .bn-block:not(:has(.bn-toggle-wrapper))
      .bn-block-group
      .bn-block-outer:not([data-prev-depth-changed])::before {
      border-left: none;
    }

    .bn-toolbar {
      max-width: 95vw;
    }

    /**
    * Quotes
    */
    blockquote {
      border-left: 4px solid
        var(--c--contextuals--border--semantic--neutral--secondary);
      font-style: italic;
    }

    /**
    * Right-to-left blocks
    * Blocks get dir="auto". BlockNote uses physical sides (quote bar,
    * nesting margin) and justify-content for alignment: mirror them in
    * right-to-left blocks. File blocks stay left-to-right (below), which
    * :dir() ignores, hence their exclusion.
    */
    .bn-block-content:dir(rtl)[data-content-type='quote'] blockquote {
      border-left: none;
      border-right: 4px solid
        var(--c--contextuals--border--semantic--neutral--secondary);
      padding-left: 0;
      padding-right: 1em;
    }
    .bn-block-content:dir(rtl):not([data-file-block])[data-text-alignment='right'] {
      justify-content: flex-start !important;
    }
    .bn-block-content:dir(rtl) ~ .bn-block-group {
      margin-left: 0;
      margin-right: 24px;
    }

    /**
    * dir="auto" also reads the caption of images and files: keep their
    * layout left-to-right so a Hebrew caption does not move the image, and
    * let the caption take its own direction, unless it is explicitly aligned.
    */
    .bn-block-content[data-file-block] {
      direction: ltr;
    }
    .bn-block-content[data-file-block] .bn-file-caption {
      unicode-bidi: plaintext;
    }
    .bn-block-content[data-file-block]:not([data-text-alignment])
      .bn-file-caption {
      text-align: start;
    }

    /**
    * AI
    */
    ins,
    [data-type='modification'] {
      background: var(--c--contextuals--background--semantic--brand--secondary);
      border-bottom: 2px solid
        var(--c--contextuals--border--semantic--brand--secondary);
      color: var(--c--contextuals--content--semantic--brand--primary);
    }

    /**
    * Tables
    */
    .ProseMirror .selectedCell:after {
      background: var(--c--contextuals--background--semantic--brand--tertiary);
      mix-blend-mode: multiply;
    }
    /**
    * Dark scheme: colors BlockNote hardcodes for a light background
    */
    &[data-color-scheme='dark'] {
      .ProseMirror .selectedCell:after {
        mix-blend-mode: screen;
      }
      [data-content-type='quote'] blockquote {
        color: var(--c--contextuals--content--semantic--neutral--tertiary);
      }
      [data-content-type='table'] th,
      [data-content-type='table'] td {
        border-color: var(
          --c--contextuals--border--semantic--neutral--secondary
        );
      }
      [data-file-block] .bn-add-file-button {
        color: var(--c--contextuals--content--semantic--neutral--tertiary);
        background-color: var(
          --c--contextuals--background--semantic--neutral--tertiary
        );
      }
    }
    .bn-table-drop-cursor, .ProseMirror .column-resize-handle {
      background-color: var(
        --c--contextuals--background--semantic--brand--tertiary
      );
    }

    /**
    * Divider
    */
    .bn-block-content[data-content-type='divider'] {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 28px;
      padding: 0;
    }
    .bn-block-content[data-content-type='divider'] hr {
      flex: 1 1 100%;
      width: 100%;
      height: 1px;
      margin: 0;
      border: 0;
      border-radius: 11px;
      background: var(--c--contextuals--border--surface--primary);
    }
    .bn-block-content[data-content-type='divider'].ProseMirror-selectednode hr {
      height: 9.5px;
      outline: 0 !important;
      box-shadow: none;
      border: 4px solid
        var(--c--contextuals--border--semantic--brand--tertiary);
      background: var(--c--contextuals--border--semantic--brand--secondary);
    }

    /**
    * Sub-docs: BlockNote draws the node selection as an ::after overlay
    * (translucent fill + inset ring). The fill is unwanted over the list, the
    * ring is kept, around the block, to show what the keyboard would delete.
    * Forced colors drop the box-shadow and paint the transparent outline.
    */
    .bn-block-content[data-content-type='docChildren'].ProseMirror-selectednode
      > *::after,
    .ProseMirror-selectednode
      > .bn-block-content[data-content-type='docChildren']
      > *::after {
      inset: -2px -6px;
      background-color: transparent;
      box-shadow: inset 0 0 0 2px var(--c--globals--colors--brand-400);
      outline: 2px solid transparent;
      outline-offset: -2px;
    }

    /**
    * Checklist items
    */
    .bn-block-content[data-content-type='checkListItem'] > div > input {
      accent-color: var(--c--contextuals--content--semantic--brand--secondary);
    }
    /**
    * Keep the non-editable checkbox wrapper out of the vertical caret
    * navigation, otherwise ArrowUp from the start of an item skips the item
    * above. Remove once BlockNote ships this fix:
    * https://github.com/TypeCellOS/BlockNote/pull/3223
    */
    .bn-block-content[data-content-type='checkListItem'] > div:has(> input) {
      user-select: none;
    }

    /**
      * Headings
      * Ensure consistent spacing between headings and paragraphs
    */
    [data-content-type='heading'] {
      --level: 1.875rem;
      padding-top: 3px;
      &[data-level='2'] {
        --level: 1.5rem;
      }
      &[data-level='3'] {
        --level: 1.25rem;
      }
      &[data-level='4'] {
        --level: 1.125rem;
      }
      &[data-level='5'] {
        --level: 1rem;
      }
      &[data-level='6'] {
        --level: 0.875rem;
      }
    }
    & .bn-default-styles h1 {
      font-size: 1.875rem;
    }
    & .bn-default-styles h2 {
      font-size: 1.5rem;
    }
    & .bn-default-styles h3 {
      font-size: 1.25rem;
    }
    & .bn-default-styles h4 {
      font-size: 1.125rem;
    }
    & .bn-default-styles h5 {
      font-size: 1rem;
    }
    & .bn-default-styles h6 {
      font-size: 0.875rem;
    }
    & .bn-block-outer:not(:first-child):not(:has([data-content-type="toggleListItem"])) {
      &:has(h1) {
        margin-top: 32px;
      }
      &:has(h2) {
        margin-top: 24px;
      }
      &:has(h3) {
        margin-top: 16px;
      }
    }

    & .bn-inline-content code {
      background-color: var(
        --c--contextuals--background--semantic--neutral--secondary
      );
      padding: 2px;
      border-radius: 4px;
    }

    @media screen and (width <= 768px) {
      & .bn-editor {
        padding-right: 36px;
      }
    }

    @media screen and (width <= 560px) {
      .--docs--doc-readonly & .bn-editor {
        padding-left: 10px;
      }
      & .bn-editor {
        padding-right: 10px;
      }
      [data-content-type='heading'] {
        --level: 1.6rem;
        &[data-level='2'] {
          --level: 1.35rem;
        }
        &[data-level='3'] {
          --level: 1.2rem;
        }
        &[data-level='4'] {
          --level: 1.125rem;
        }
        &[data-level='5'] {
          --level: 1rem;
        }
        &[data-level='6'] {
          --level: 0.875rem;
        }
      }
      & .bn-editor h1 {
        font-size: 1.6rem;
      }
      .bn-block-content[data-is-empty-and-focused][data-content-type='paragraph']:has(.ProseMirror-trailingBreak:only-child)::after {
        font-size: 14px;
      }
    }
  }
`;
