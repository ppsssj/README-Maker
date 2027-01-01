# Changelog

## 0.1.0

The editor has been rebuilt. You now write on the page itself, the way it will look on GitHub.

### Added

- Write without Markdown symbols: `Enter` starts the next paragraph, and `/` or the + button adds headings, lists, tables, images, code and more.
- Select text for bold, italic, strikethrough, code and links.
- Edit tables, nested lists, checklists and quotes in place.
- Paste or drop images. They are copied to an `assets` folder next to the file.
- HTML is shown as a page, with its source one click away.
- Buttons in the title bar switch between the editor and the Markdown source.
- Drag blocks or press `Alt+↑` and `Alt+↓` to move them.
- Editor menus in English and Korean.

### Changed

- Saving writes back only the blocks you edited. The rest of the file keeps its original text.
- Markdown that cannot be edited in place is kept as written and can be edited as source.

### Fixed

- Typing right before the file changes elsewhere no longer loses text.
- Saving right after typing, or while composing Korean text, includes the last input.
- Typing right after select all no longer loses the first letters.
- Undo right after typing takes back only the last input.
- Code that contains ``` no longer breaks out of its code block.
- Level 5 and 6 headings show their real level.

## 0.0.2

- Block-based editor that opens with `Ctrl+Shift+V`.
