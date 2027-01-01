# Readme Maker

**Write your README the way it looks on GitHub, inside VS Code.**

No Markdown symbols to remember, and no jumping between the source and a preview. You edit the page itself, and Readme Maker keeps a clean Markdown file underneath.

![Writing a README from an empty file: a title, bold text, a pasted image and a code block](docs/media/write.gif)

[Watch the full demo (1:43)](https://github.com/ppsssj/README-Maker/blob/main/docs/media/demo.mp4) · [한국어 안내](https://github.com/ppsssj/README-Maker/blob/main/README_KO.md)

## Why Readme Maker

A README is read as a page but written as code. You type symbols, check the preview, find your place again and fix a table one `|` at a time. Here is one file in both views:

| Markdown source | The same file in Readme Maker |
| --- | --- |
| ![Markdown source with HTML tags, list markers and table pipes](docs/media/before.png) | ![The same README shown as a page, with a logo, a centered title, lists and a table](docs/media/after.png) |

And this is what changes while you write:

| | Markdown by hand | Readme Maker |
| --- | --- | --- |
| Make text bold | Type `**` on both sides | Select it, then press `Ctrl+B` |
| Add a table | Line up pipes and dashes | Type `/table` and fill in the cells |
| Add a screenshot | Save the file, then write its path | Paste it |
| See the result | Open a preview next to the source | You are already looking at it |

## Your file stays yours

Open a README you already have, change what you need and save. Only the parts you edit are written back. In this recording, two edits become two changed lines:

![Editing a table cell and a checklist in an existing README, then opening the source and the Git diff](docs/media/edit.gif)

There is no separate format and nothing to export. The result is a normal `.md` file that works with Git, GitHub and any other editor.

## Install

Search for **Readme Maker** in the Extensions view of VS Code, or run:

```bash
code --install-extension ppsssj.readme-maker
```

## Get started

1. Open a `.md` file. An empty one is fine.
2. Click the pencil button in the title bar, **Edit with Readme Maker**.
3. Write. Press `Enter` for a new paragraph, or type `/` to add something else.
4. Save with `Ctrl+S`, as usual.

The `</>` button takes you to the Markdown source, and the pencil brings you back.

To always open Markdown files this way, right-click a file, then choose **Open With… > Configure default editor for '*.md' > Readme Maker**.

## What you can do

### Add anything with `/`

Headings, lists, checklists, images, tables, code, quotes and dividers. You can also click the **+** button next to any block.

![The menu that opens when you type a slash](docs/media/menu.png)

### Fill in tables like tables

`Tab` moves to the next cell. Buttons below the table add and delete rows and columns.

![Adding a table and filling it in with the keyboard](docs/media/table.gif)

### Format by selecting

Select text for bold, italic, strikethrough, code and links. Press `Tab` in a list to nest an item, or click a checkbox to tick it.

### Paste or drop images

Images are copied to an `assets` folder next to your file and linked for you. Click one to describe or replace it.

### Keep your theme

The editor uses your VS Code colors and fonts, light or dark. Its menus are in English and Korean.

![Readme Maker in a light theme](docs/media/light.png)

## Shortcuts

| Keys | Action |
| --- | --- |
| `/` | Add a block |
| `Ctrl+B`, `Ctrl+I`, `Ctrl+E` | Bold, italic, code |
| `Ctrl+K` | Add or edit a link |
| `Tab`, `Shift+Tab` | Nest or un-nest a list item, move between table cells |
| `Alt+↑`, `Alt+↓` | Move a block. You can also drag its handle |
| `Ctrl+Z`, `Ctrl+Y` | Undo, redo |
| `Ctrl+Shift+V` | Open Readme Maker next to the source |

On macOS, use `Cmd` instead of `Ctrl`. While Readme Maker is installed, `Ctrl+Shift+V` opens it instead of the built-in preview, which is still on `Ctrl+K V`.

## What is supported

| Edited in place | Shown, and edited as source |
| --- | --- |
| Headings, paragraphs, links, images | HTML, such as centered logos and badges |
| Bold, italic, strikethrough, inline code | GitHub alerts (`> [!NOTE]`) and math |
| Nested lists and checklists | Footnotes and link references |
| Tables, quotes, code blocks, dividers | Front matter |

For anything in the right column, point at it and choose **Edit source**. Until you do, it is kept exactly as written.

## Known limits

- When you edit a block, its Markdown may be tidied, for example the spacing inside a table row. Blocks you do not touch are not changed.
- Code blocks have no syntax colors in the editor. Mermaid diagrams are shown as code.
- Text is laid out close to GitHub, but not pixel for pixel. The last word is always GitHub.
- It needs the desktop version of VS Code, 1.92 or later. It does not run on vscode.dev.
- It is tested on Windows and Linux. macOS has not been tested yet.

## Settings

| Setting | Values | |
| --- | --- | --- |
| `readmeMaker.language` | `auto`, `en`, `ko` | Language of the editor menus |

## Feedback

Found a problem, or a README that does not look right? [Open an issue](https://github.com/ppsssj/README-Maker/issues) and include the Markdown if you can.

To work on the extension, run `npm install` and `npm run compile`, then press `F5` in VS Code. `npm test` runs the tests.

## License

[MIT](LICENSE)
