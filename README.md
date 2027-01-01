# Readme Maker

**Write your README the way it looks on GitHub, inside VS Code.**

You do not need to know Markdown. Everything is on a button: headings, lists, tables, images, code. You edit the page itself, and Readme Maker keeps a clean Markdown file underneath.

![Writing a README from an empty file: a title, bold text, a pasted image and a code block](docs/media/write.gif)

[Watch the full demo (1:53)](https://github.com/ppsssj/README-Maker/blob/main/docs/media/demo.mp4) · [한국어 안내](https://github.com/ppsssj/README-Maker/blob/main/README_KO.md)

## Why Readme Maker

A README is read as a page but written as code. You type symbols, check the preview, find your place again and fix a table one `|` at a time. Here is one file in both views:

| Markdown source | The same file in Readme Maker |
| --- | --- |
| ![Markdown source with HTML tags, list markers and table pipes](docs/media/before.png) | ![The same README shown as a page, with a logo, a centered title, lists and a table](docs/media/after.png) |

And this is what changes while you write:

| | Markdown by hand | Readme Maker |
| --- | --- | --- |
| Make text bold | Type `**` on both sides | Select it and click **B** |
| Add a table | Line up pipes and dashes | Click **Table** and fill in the cells |
| Add a screenshot | Save the file, then write its path | Paste it, or click **Image** |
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
2. Click **Edit with Readme Maker** at the top right. You can also right-click the file in the Explorer.
3. Write, and use the buttons above the page.
4. Save with `Ctrl+S`, as usual.

![A new README in Readme Maker, with a toolbar at the top and hints where to write](docs/media/start.png)

The `</>` button shows the Markdown source.

To always open Markdown files this way, right-click a file, then choose **Open With… > Configure default editor for '*.md' > Readme Maker**.

## What you can do

### Do everything from the toolbar

Choose between text and headings, format what you selected, or add a list, image, table, code block, quote or divider. New elements go in at the cursor, or right below the block you are in.

The **+** button next to a line does the same where you are writing. The handle beside it moves, changes or deletes a block.

### Fill in tables like tables

Click **Table** and type. `Tab` moves to the next cell, and buttons beside the table add and delete rows and columns.

![Adding a table from the toolbar and filling it in](docs/media/table.gif)

### Or keep your hands on the keyboard

Type `/` on an empty line and a few letters, such as `/table` or `/h2`, and press `Enter`. Shortcuts like `Ctrl+B` and `Ctrl+K` work too, and so does Markdown itself: `## `, `- ` or `> ` at the start of a line.

### Add images your way

Click **Image**, paste a screenshot or drop a file. Images are copied to an `assets` folder next to your file and linked for you. Click one to describe or replace it.

### Keep your theme

The editor uses your VS Code colors and fonts, light or dark. Its menus are in English and Korean.

![Readme Maker in a light theme](docs/media/light.png)

## Shortcuts

| Keys | Action |
| --- | --- |
| `/` | Add an element by name |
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
