import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Module from "node:module";
import { buildSync } from "esbuild";
import { Browser, chromium, Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CASES } from "./cases";

/**
 * Runs the real extension code and the real editor page in Chrome. Only the
 * `vscode` API is replaced, by the small in-memory document below.
 */
const CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"].find((path) => path && existsSync(path));

type Listener = (event: any) => void;
const uri = (path: string) => ({ fsPath: path, toString: () => `file://${path}` });
class Position { constructor(public line: number, public character: number) {} }
class Range { constructor(public start: Position, public end: Position) {} }

const host = {
  text: "", eol: 1, edits: [] as Array<{ range: Range; text: string }>, warnings: [] as string[], clipboard: "", commands: [] as string[],
  onChange: [] as Listener[], onSave: [] as Listener[], provider: undefined as any, delay: 0,
  replace(range: Range, text: string) {
    const lines = this.text.split(/\r?\n/);
    const eol = this.eol === 2 ? "\r\n" : "\n";
    const offset = (p: Position) => lines.slice(0, p.line).join(eol).length + (p.line ? eol.length : 0) + p.character;
    this.set(this.text.slice(0, offset(range.start)) + text + this.text.slice(offset(range.end)));
  },
  set(text: string, reason?: number) {
    this.text = text;
    this.onChange.forEach((listener) => listener({ document, contentChanges: [{}], reason }));
  },
  async save() {
    const waits: Array<Promise<Array<{ range: Range; text: string }>>> = [];
    this.onSave.forEach((listener) => listener({ document, waitUntil: (wait: any) => waits.push(wait) }));
    for (const edits of await Promise.all(waits)) {
      edits.forEach((item) => this.replace(item.range, item.text));
    }
    return this.text;
  }
};
const document = { uri: uri("/w/README.md"), get eol() { return host.eol; }, getText: () => host.text };
const subscribe = (list: Listener[]) => (listener: Listener) => {
  list.push(listener);
  return { dispose: () => list.splice(list.indexOf(listener), 1) };
};
const vscode = {
  EndOfLine: { LF: 1, CRLF: 2 }, ViewColumn: { One: 1, Beside: -2 }, TextDocumentChangeReason: { Undo: 1, Redo: 2 }, Position, Range,
  TextEdit: { replace: (range: Range, text: string) => ({ range, text }) },
  WorkspaceEdit: class { range!: Range; text!: string; replace(_: unknown, range: Range, text: string) { this.range = range; this.text = text; } },
  Uri: { file: uri, joinPath: (base: any, ...parts: string[]) => uri(join(base.fsPath, ...parts)), parse: uri },
  commands: { registerCommand: () => ({}), executeCommand: async (name: string) => { host.commands.push(`${name}: ${host.text}`); } },
  env: { language: "en", openExternal: async () => true, clipboard: { writeText: async (text: string) => { host.clipboard = text; } } },
  window: {
    registerCustomEditorProvider: (_: string, provider: unknown) => { host.provider = provider; return {}; },
    setStatusBarMessage: () => undefined, showErrorMessage: async () => undefined,
    showWarningMessage: async (text: string, action: string) => { host.warnings.push(text); return action; }
  },
  workspace: {
    getWorkspaceFolder: () => undefined, getConfiguration: () => ({ get: (_: string, value: unknown) => value }),
    onDidChangeTextDocument: subscribe(host.onChange), onWillSaveTextDocument: subscribe(host.onSave),
    applyEdit: async (edit: any) => { host.edits.push(edit); host.replace(edit.range, edit.text); return true; }
  }
};

const out = mkdtempSync(join(tmpdir(), "readme-maker-"));
let browser: Browser;
let page: Page;

async function open(text: string, eol = 1): Promise<void> {
  host.onChange.length = host.onSave.length = host.edits.length = host.warnings.length = 0;
  Object.assign(host, { text, eol, clipboard: "" });
  page = await browser.newPage();
  page.setDefaultTimeout(5000);
  let receive: Listener = () => undefined;
  await page.exposeFunction("__post", (message: unknown) => receive(message));
  await page.addInitScript(() => {
    (window as any).acquireVsCodeApi = () => ({ postMessage: (message: unknown) => (window as any).__post(message) });
  });
  const webview = {
    html: "", options: {}, cspSource: "", asWebviewUri: (value: any) => `http://editor.test${value.fsPath.replace(/^[A-Z]:|\\/g, (part: string) => part === "\\" ? "/" : "")}`,
    onDidReceiveMessage: (listener: Listener) => { receive = listener; return { dispose: () => undefined }; },
    // The page may already be closed when a test ends.
    postMessage: (message: unknown) => page.evaluate((value) => window.postMessage(value, "*"), message).catch(() => undefined)
  };
  await host.provider.resolveCustomTextEditor(document, { webview, active: true, onDidChangeViewState: () => undefined, onDidDispose: () => undefined });
  await page.route("http://editor.test/**", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    if (!name) {
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: webview.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "")
      });
    }
    return name.startsWith("editor.")
      ? route.fulfill({ contentType: name.endsWith("js") ? "text/javascript; charset=utf-8" : "text/css", path: join(out, name) })
      : route.abort();
  });
  await page.goto("http://editor.test/");
  await page.waitForFunction(() => !document.body.classList.contains("loading"));
}

const paragraph = (nth = 0) => page.locator(".ProseMirror > p").nth(nth);
const typeAtEnd = async (target: ReturnType<typeof paragraph>, text: string): Promise<void> => {
  await click(target);
  await page.keyboard.press("End");
  await page.keyboard.type(text);
};
/** ProseMirror restores the caret of a click for a few milliseconds, faster than anyone presses a key. */
const click = async (target: ReturnType<typeof paragraph>, options = {}): Promise<void> => {
  await target.click(options);
  await page.waitForTimeout(250);
};
const settle = () => page.waitForTimeout(300);
const press = async (...keys: string[]): Promise<void> => {
  for (const key of keys) {
    await page.keyboard.press(key);
  }
};

describe.skipIf(!CHROME)("editor page", () => {
  beforeAll(async () => {
    buildSync({ entryPoints: [join(__dirname, "../src/editor/main.ts")], bundle: true, platform: "browser",
      format: "iife", target: "chrome120", outfile: join(out, "editor.js") });
    const code = buildSync({ entryPoints: [join(__dirname, "../src/extension.ts")], bundle: true, write: false,
      platform: "node", format: "cjs", external: ["vscode"] }).outputFiles[0].text;
    const module = { exports: {} as any };
    const require = Module.createRequire(__filename);
    new Function("require", "module", "exports", "__dirname", code)(
      (id: string) => id === "vscode" ? vscode : require(id), module, module.exports, join(__dirname, "../out"));
    module.exports.activate({ subscriptions: [] });
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  });
  afterEach(() => page?.close());
  afterAll(() => browser?.close());

  const everything = Object.values(CASES).join("\n\nText\n\n");

  describe("the file", () => {
    it("is not changed by opening it", async () => {
      await open(everything);
      await settle();
      expect(host.edits).toHaveLength(0);
    });

    it("changes only where something was typed", async () => {
      await open(`# Title\n\n${everything}\n`);
      await page.locator(".ProseMirror h1").first().click();
      await press("End");
      await page.keyboard.type("!");
      await settle();
      expect(host.text).toBe(`# Title!\n\n${everything}\n`);
      expect(host.edits.at(-1)!.text).toBe("!");
    });

    for (const [name, source] of Object.entries(CASES)) {
      it(`keeps ${name} when the text around it is edited`, async () => {
        await open(`Intro\n\n${source}\n\nOutro\n`);
        await typeAtEnd(paragraph(), "!");
        await typeAtEnd(page.locator(".ProseMirror > p").last(), "?");
        await settle();
        expect(host.text).toBe(`Intro!\n\n${source}\n\nOutro?\n`);
      });
    }

    it("keeps the other lines of a list as they were written", async () => {
      await open("*   one\n*   two *x*\n\n    + deep\n*   three\n");
      await typeAtEnd(page.locator("li p").first(), "!");
      await settle();
      expect(host.text).toContain("two *x*\n\n    + deep\n*   three\n");
      expect(host.text).toMatch(/^\*\s+one!\n/);
    });

    it("keeps link references in an edited paragraph working", async () => {
      await open("See [the docs][d].\n\n[d]: https://example.com\n");
      await typeAtEnd(paragraph(), " ok");
      await settle();
      expect(host.text).toMatch(/^See \[the docs\](\[d\]|\(https:\/\/example\.com\))\. ok\n\n\[d\]: https:\/\/example\.com\n$/);
    });

    it("keeps CRLF line endings", async () => {
      await open("# A\r\n\r\n- a\r\n  - b\r\n\r\nEnd\r\n", 2);
      await typeAtEnd(paragraph(), "!");
      await press("Enter");
      await page.keyboard.type("x");
      await settle();
      expect(host.text).toBe("# A\r\n\r\n- a\r\n  - b\r\n\r\nEnd!\r\n\r\nx\r\n");
    });

    it("keeps the rest of real READMEs when one paragraph is edited", { timeout: 240_000 }, async () => {
      const root = join(__dirname, "..", "node_modules");
      const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => /readme\.md$/i.test(file));
      const step = Math.ceil(files.length / 40);
      for (const file of files.filter((_, index) => index % step === 0)) {
        const text = readFileSync(join(root, file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        await open(text);
        if (await paragraph().count()) {
          await click(paragraph(), { position: { x: 1, y: 8 } });
          await press("Home");
          await page.keyboard.type("QZQ");
          await settle();
          const at = host.text.indexOf("QZQ");
          const tail = host.text.slice(host.text.indexOf("\n\n", at));
          expect(text.endsWith(tail) && text.startsWith(host.text.slice(0, at)), file).toBe(true);
        }
        await page.close();
      }
    });
  });

  describe("writing without Markdown", () => {
    it("starts an empty file with a title and goes on with Enter", async () => {
      await open("");
      await page.keyboard.type("My project");
      await press("Enter");
      await page.keyboard.type("What it does.");
      await settle();
      expect(host.text).toBe("# My project\n\nWhat it does.\n");
    });

    it("writes a whole README with the buttons alone", async () => {
      await open("");
      const tool = (name: string) => page.getByRole("toolbar").getByRole("button", { name, exact: false });
      const style = async (name: string) => {
        await tool("Text or heading").click();
        await page.getByRole("menuitem", { name }).click();
      };
      await page.keyboard.type("Timer");
      await click(paragraph());
      await page.keyboard.type("A ");
      await tool("Bold").click();
      await page.keyboard.type("quiet");
      await tool("Bold").click();
      await page.keyboard.type(" timer.");
      await press("Enter");
      await style("Heading 2");
      await page.keyboard.type("Start");
      await tool("Code block").click();
      await page.keyboard.type("npm i");
      await tool("Bulleted list").click();
      await page.keyboard.type("one");
      await press("Enter");
      await page.keyboard.type("two");
      await tool("Table").click();
      await page.keyboard.type("Key");
      await press("Tab");
      await page.keyboard.type("Use");
      await tool("Checklist").click();
      await page.keyboard.type("todo");
      await tool("Divider").click();
      await page.keyboard.type("Docs");
      await tool("Link").click();
      await page.keyboard.type("example.com");
      await press("Enter");
      await settle();
      expect(host.text.replace(/ +\|/g, " |").replace(/-+ \|/g, "- |")).toBe([
        "# Timer", "A **quiet** timer.", "## Start", "```\nnpm i\n```", "- one\n- two",
        "| Key | Use |\n| - | - |\n| | |\n| | |", "- [ ] todo", "---", "[Docs](https://example.com)\n"
      ].join("\n\n"));
    });

    it("never turns a title, a table or code into a list, and turns a list back into text", async () => {
      await open("# A\n\nText\n");
      const list = page.getByRole("toolbar").getByRole("button", { name: "Bulleted list" });
      await click(page.locator("h1"));
      await list.click();
      await page.keyboard.type("x");
      await settle();
      expect(host.text).toBe("# A\n\n- x\n\nText\n");
      await click(paragraph());
      await list.click();
      expect(await list.getAttribute("class")).toContain("active");
      await list.click();
      await settle();
      expect(host.text).toBe("# A\n\n- x\n\nText\n");
      await paragraph().click({ clickCount: 3 });
      await page.getByRole("toolbar").getByRole("button", { name: "Checklist" }).click();
      await settle();
      expect(host.text).toContain("- [ ] Text\n");
    });

    it("adds a block below from the + button without typing into the text", async () => {
      await open("One\n\nTwo\n");
      await click(paragraph());
      await page.getByRole("button", { name: "Add below" }).click();
      await settle();
      expect(host.text).toBe("One\n\nTwo\n");
      await page.getByRole("menuitem", { name: "Heading 2" }).click();
      await page.keyboard.type("H");
      await settle();
      expect(host.text).toBe("One\n\n## H\n\nTwo\n");
    });

    it("adds to the top of a file that was just opened, not to its unseen end", async () => {
      await open("# A\n\nOne\n\nTwo\n");
      await page.getByRole("toolbar").getByRole("button", { name: "Divider" }).click();
      await settle();
      expect(host.text).toBe("# A\n\n---\n\nOne\n\nTwo\n");
    });

    it("keeps the + button under the mouse while the text scrolls", async () => {
      await open(Array.from({ length: 80 }, (_, i) => `Line ${i}`).join("\n\n"));
      await paragraph(3).hover();
      await page.mouse.wheel(0, 900);
      await settle();
      await page.getByRole("button", { name: "Add below" }).click();
      await page.getByRole("menuitem", { name: "Divider" }).click();
      await settle();
      expect(host.text).toMatch(/Line [12]\d\n\n---\n\n/);
    });

    it("still understands Markdown typed at the start of a line", async () => {
      await open("# A\n");
      await typeAtEnd(page.locator("h1"), "");
      await press("Enter");
      await page.keyboard.type("## B");
      await press("Enter");
      await page.keyboard.type("- c");
      await press("Enter", "Enter");
      await page.keyboard.type("> d");
      await settle();
      expect(host.text).toBe("# A\n\n## B\n\n- c\n\n> d\n");
    });

    it("keeps the + button in sight next to a list longer than the window", async () => {
      await open(Array.from({ length: 80 }, (_, i) => `- Item ${i}`).join("\n"));
      await page.locator("li").nth(60).scrollIntoViewIfNeeded();
      await page.locator("li").nth(60).hover();
      await page.getByRole("button", { name: "Add below" }).click();
      await page.getByRole("menuitem", { name: "Divider" }).click();
      await settle();
      expect(host.text).toMatch(/- Item 79\n\n---\n$/);
    });

    it("keeps the caret clear of the toolbar", async () => {
      await open(Array.from({ length: 80 }, (_, i) => `Line ${i}`).join("\n\n"));
      await click(paragraph(40));
      for (let i = 0; i < 30; i += 1) {
        await press("ArrowUp");
      }
      await settle();
      const line = await paragraph(10).boundingBox();
      const top = await page.locator("#top").boundingBox();
      expect(line!.y).toBeGreaterThanOrEqual(top!.y + top!.height);
    });

    it("adds a list, a nested item and a table from the / menu", async () => {
      await open("# A\n");
      await page.locator("h1").click();
      await press("End", "Enter");
      await page.keyboard.type("/bul");
      await press("Enter");
      await page.keyboard.type("one");
      await press("Enter", "Tab");
      await page.keyboard.type("two");
      await press("Enter", "Enter", "Enter");
      await page.keyboard.type("/table");
      await press("Enter");
      await page.keyboard.type("Name");
      await press("Tab");
      await page.keyboard.type("Use");
      await settle();
      expect(host.text).toMatch(/^# A\n\n- one\n {2}- two\n\n\| Name +\| Use +\|\n\| -+ +\| -+ +\|\n/);
      expect(host.text).not.toContain("/");
    });

    it("makes selected text bold and links it", async () => {
      await open("Read this\n");
      await paragraph().dblclick({ position: { x: 50, y: 10 } });
      await press("Control+B");
      await page.locator(".bar").getByRole("button", { name: /^Link/ }).click();
      await page.keyboard.type("example.com/docs");
      await press("Enter");
      await settle();
      expect(host.text).toBe("Read **[this](https://example.com/docs)**\n");
    });

    it("keeps Korean readable when bold text ends with punctuation", async () => {
      await open("중요(필수)는 이것\n");
      await click(paragraph());
      await press("Home");
      for (let i = 0; i < 6; i += 1) {
        await press("Shift+ArrowRight");
      }
      await press("Control+B");
      await settle();
      expect(host.text).toBe("**중요(필수**)는 이것\n");
    });

    it("leaves a code block or a table at the end of the file with the down key", async () => {
      await open("```\na\n```\n");
      await typeAtEnd(page.locator("code"), "");
      await press("ArrowDown");
      await page.keyboard.type("after");
      await settle();
      expect(host.text).toBe("```\na\n```\n\nafter\n");
      await page.close();
      await open("| a |\n|---|\n| b |\n");
      await typeAtEnd(page.locator("td"), "");
      await press("ArrowDown");
      await page.keyboard.type("after");
      await settle();
      expect(host.text).toBe("| a |\n|---|\n| b |\n\nafter\n");
    });

    it("turns a heading into text with Backspace at its start", async () => {
      await open("One\n\n## Two\n");
      await click(page.locator("h2"));
      await press("Home", "Backspace");
      await settle();
      expect(host.text).toBe("One\n\nTwo\n");
    });

    it("ticks a checkbox with the mouse", async () => {
      await open("- [ ] a\n- [ ] b\n");
      await page.locator("li").nth(1).click({ position: { x: 9, y: 12 } });
      await settle();
      expect(host.text).toBe("- [ ] a\n- [x] b\n");
    });

    it("moves a block with Alt+Up", async () => {
      await open("One\n\n<div>x</div>\n\nTwo\n");
      await click(paragraph(1));
      await press("Alt+ArrowUp", "Alt+ArrowUp");
      await settle();
      expect(host.text).toBe("Two\n\nOne\n\n<div>x</div>\n");
    });

    it("writes Markdown characters typed as text so that they stay text", async () => {
      await open("One\n\nTwo\n");
      await typeAtEnd(paragraph(), " 2 * 3 * 4 <!-- [b] _c");
      await settle();
      const text = host.text;
      await page.close();
      await open(text);
      expect(await page.locator(".ProseMirror > p").allInnerTexts()).toEqual(["One 2 * 3 * 4 <!-- [b] _c", "Two"]);
    });
  });

  describe("saving and changes elsewhere", () => {
    it("keeps both the typed text and a change made elsewhere", async () => {
      await open("One\n\nTwo\n");
      await typeAtEnd(paragraph(), " typed");
      host.set("One\n\nTwo\n\n\nOutside\n");
      await settle();
      expect(host.text).toBe("One typed\n\nTwo\n\n\nOutside\n");
      await page.keyboard.type("?");
      await settle();
      expect(host.text).toBe("One typed?\n\nTwo\n\n\nOutside\n");
    });

    it("does not overwrite an outside change to the same text, and offers the typed version", async () => {
      await open("One\n");
      await typeAtEnd(paragraph(), " typed");
      host.set("Uno\n");
      await settle();
      expect(host.text).toBe("Uno\n");
      expect(host.warnings).toHaveLength(1);
      expect(host.clipboard).toBe("One typed\n");
    });

    it("includes the last keystrokes when saving at once", async () => {
      await open("One\n");
      await typeAtEnd(paragraph(), " now");
      expect(await host.save()).toBe("One now\n");
    });

    it("includes Korean text that is still being composed when saving", async () => {
      await open("안녕\n");
      await typeAtEnd(paragraph(), " ");
      const session = await page.context().newCDPSession(page);
      await session.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
      expect(await host.save()).toBe("안녕 한\n");
      await session.send("Input.insertText", { text: "한" });
      await settle();
      expect(host.text).toBe("안녕 한\n");
    });

    it("writes pending input before undo, and puts the caret where the text changed", async () => {
      await open("One\n\nTwo\n");
      host.commands.length = 0;
      await typeAtEnd(paragraph(), " x");
      await press("Control+Z");
      await settle();
      expect(host.commands).toEqual(["undo: One x\n\nTwo\n"]);
      host.set("One\n\nTwo\n", 1);
      await settle();
      await page.keyboard.type("!");
      await settle();
      expect(host.text).toBe("One!\n\nTwo\n");
    });

    it("undoes an empty line, which the file does not know about, by itself", async () => {
      await open("One\n");
      host.commands.length = 0;
      await typeAtEnd(paragraph(), "");
      await press("Enter", "Control+Z");
      await settle();
      expect(host.commands).toEqual([]);
      expect(await page.locator(".ProseMirror > p").count()).toBe(1);
    });

    it("keeps select all and bold from VS Code, which would run its own command", async () => {
      await open("Title\n");
      await page.evaluate(() => window.addEventListener("keydown", (event) => {
        (window as any).__seen = [...((window as any).__seen ?? []), event.key];
      }));
      await click(paragraph());
      await press("Control+A", "Control+B");
      await settle();
      expect(host.text).toBe("**Title**\n");
      await press("Control+A");
      await page.keyboard.type("x");
      await settle();
      expect(host.text).toBe("x\n");
      expect(await page.evaluate(() => (window as any).__seen)).toEqual(["Control", "Control", "Control", "x"]);
    });
  });

  describe("protected content", () => {
    it("shows HTML as it will look and lets its source be edited", async () => {
      await open('<h1 align="center">Hi</h1>\n\nEnd\n');
      expect(await page.locator(".protected h1").innerText()).toBe("Hi");
      await page.locator(".protected").hover();
      await page.getByRole("button", { name: "Edit source" }).click();
      await page.locator("textarea").fill('<h1 align="center">Hello</h1>');
      await settle();
      expect(host.text).toBe('<h1 align="center">Hello</h1>\n\nEnd\n');
    });

    it("does not show the comment that keeps two lists apart", async () => {
      await open("- a\n\n<!-- -->\n\n- b\n");
      expect(await page.locator(".protected").isVisible()).toBe(false);
      await typeAtEnd(page.locator("li p").last(), "!");
      await settle();
      expect(host.text).toBe("- a\n\n<!-- -->\n\n- b!\n");
    });

    it("never runs scripts from the file", async () => {
      await open('<div><img src="x" onerror="window.__bad = 1"><script>window.__bad = 1</script>ok</div>\n');
      await settle();
      expect(await page.evaluate(() => (window as any).__bad)).toBeUndefined();
    });

    it("holds back an unsafe edit, says so, and recovers", async () => {
      await open("<div>x</div>\n\nEnd\n");
      await page.locator(".protected").hover();
      await page.getByRole("button", { name: "Edit source" }).click();
      await page.locator("textarea").fill("<!-- note");
      await settle();
      expect(host.text).toBe("<div>x</div>\n\nEnd\n");
      expect(await page.locator("#notice").isVisible()).toBe(true);
      await page.locator("textarea").fill("<!-- note -->");
      await settle();
      expect(host.text).toBe("<!-- note -->\n\nEnd\n");
      expect(await page.locator("#notice").isVisible()).toBe(false);
    });
  });
});
