import { existsSync } from "node:fs";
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
  set(text: string) {
    this.text = text;
    this.onChange.forEach((listener) => listener({ document, contentChanges: [{}] }));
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
  EndOfLine: { LF: 1, CRLF: 2 }, ViewColumn: { One: 1, Beside: -2 }, Position, Range,
  TextEdit: { replace: (range: Range, text: string) => ({ range, text }) },
  WorkspaceEdit: class { range!: Range; text!: string; replace(_: unknown, range: Range, text: string) { this.range = range; this.text = text; } },
  Uri: { file: uri, joinPath: (base: any, ...parts: string[]) => uri(join(base.fsPath, ...parts)), parse: uri },
  commands: { registerCommand: () => ({}), executeCommand: async (name: string) => { host.commands.push(`${name}: ${host.text}`); } },
  env: { clipboard: { writeText: async (text: string) => { host.clipboard = text; } } },
  window: {
    registerCustomEditorProvider: (_: string, provider: unknown) => { host.provider = provider; return {}; },
    setStatusBarMessage: () => undefined, showErrorMessage: async () => undefined,
    showWarningMessage: async (text: string, action: string) => { host.warnings.push(text); return action; }
  },
  workspace: {
    getWorkspaceFolder: () => undefined,
    onDidChangeTextDocument: subscribe(host.onChange), onWillSaveTextDocument: subscribe(host.onSave),
    applyEdit: async (edit: any) => { host.edits.push(edit); host.replace(edit.range, edit.text); return true; }
  }
};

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
    html: "", options: {}, cspSource: "", asWebviewUri: (value: unknown) => value,
    onDidReceiveMessage: (listener: Listener) => { receive = listener; return { dispose: () => undefined }; },
    postMessage: (message: unknown) => page.evaluate((value) => window.postMessage(value, "*"), message)
  };
  await host.provider.resolveCustomTextEditor(document, { webview, onDidDispose: () => undefined });
  await page.route("http://editor.test/", (route) => route.fulfill({
    contentType: "text/html",
    body: webview.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "")
  }));
  await page.goto("http://editor.test/");
  await page.locator(".block, .empty-state").first().waitFor();
}

const typeAtEnd = async (selector: string, text: string, nth = 0): Promise<void> => {
  await page.locator(selector).nth(nth).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
};
const settle = () => page.waitForTimeout(300);

describe.skipIf(!CHROME)("editor page", () => {
  beforeAll(async () => {
    const out = buildSync({ entryPoints: [join(__dirname, "../src/extension.ts")], bundle: true, write: false,
      platform: "node", format: "cjs", external: ["vscode"] }).outputFiles[0].text;
    const module = { exports: {} as any };
    const require = Module.createRequire(__filename);
    new Function("require", "module", "exports", "__dirname", out)((id: string) => id === "vscode" ? vscode : require(id), module, module.exports, join(__dirname, "../out"));
    module.exports.activate({ subscriptions: [] });
    browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  });
  afterEach(() => page?.close());
  afterAll(() => browser?.close());

  it("does not change a file by opening it", async () => {
    await open(Object.values(CASES).join("\n\nText\n\n"));
    await settle();
    expect(host.edits).toHaveLength(0);
  });

  it("changes only the heading that was typed in", async () => {
    const rest = `\n\n${Object.values(CASES).join("\n\nText\n\n")}\n`;
    await open(`# Title${rest}`);
    await typeAtEnd(".editable.heading", "!");
    await settle();
    expect(host.text).toBe(`# Title!${rest}`);
    expect(host.edits.at(-1)!.text).toBe("!");
  });

  it("keeps CRLF line endings", async () => {
    await open("# A\r\n\r\n- a\r\n  - b\r\n\r\nEnd\r\n", 2);
    await typeAtEnd(".editable.paragraph", "!");
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");
    await settle();
    expect(host.text).toBe("# A\r\n\r\n- a\r\n  - b\r\n\r\nEnd!\r\nx\r\n");
  });

  it("keeps both the typed text and a change made elsewhere", async () => {
    await open("One\n\nTwo\n");
    await typeAtEnd(".editable.paragraph", " typed");
    host.set("One\n\nTwo\n\n\nOutside\n");
    await settle();
    expect(host.text).toBe("One typed\n\nTwo\n\n\nOutside\n");
    expect(await page.locator(".editable.paragraph").allInnerTexts()).toEqual(["One typed", "Two", "Outside"]);
    await page.keyboard.type("?");
    await settle();
    expect(host.text).toBe("One typed?\n\nTwo\n\n\nOutside\n");
  });

  it("does not overwrite an outside change to the same text, and offers the typed version", async () => {
    await open("One\n");
    await typeAtEnd(".editable.paragraph", " typed");
    host.set("Uno\n");
    await settle();
    expect(host.text).toBe("Uno\n");
    expect(host.warnings).toHaveLength(1);
    expect(host.clipboard).toBe("One typed\n");
  });

  it("includes the last keystrokes when saving at once", async () => {
    await open("One\n");
    await typeAtEnd(".editable.paragraph", " now");
    expect(await host.save()).toBe("One now\n");
    await settle();
    expect(host.text).toBe("One now\n");
  });

  it("includes Korean text that is still being composed when saving", async () => {
    await open("안녕\n");
    await typeAtEnd(".editable.paragraph", " ");
    const session = await page.context().newCDPSession(page);
    await session.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
    expect(await host.save()).toBe("안녕 한\n");
    await session.send("Input.insertText", { text: "한" });
    await settle();
    expect(host.text).toBe("안녕 한\n");
  });

  it("follows undo made by VS Code", async () => {
    await open("One\n");
    await typeAtEnd(".editable.paragraph", "!");
    await settle();
    host.set("One\n");
    await settle();
    expect(await page.locator(".editable.paragraph").innerText()).toBe("One");
    await page.keyboard.type("?");
    await settle();
    expect(host.text).toBe("One?\n");
  });

  it("handles select all itself, so VS Code does not select again over new input", async () => {
    await open("Title\n");
    await page.evaluate(() => window.addEventListener("keydown", (event) => { (window as any).__seen = [...((window as any).__seen ?? []), event.key]; }));
    await page.locator(".editable.paragraph").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("x");
    await settle();
    expect(host.text).toBe("x\n");
    expect(await page.evaluate(() => (window as any).__seen)).toEqual(["Control", "x"]);
  });

  it("writes pending input before undo and redo", async () => {
    await open("One\n");
    host.commands.length = 0;
    await typeAtEnd(".editable.paragraph", " two");
    await page.keyboard.press("Control+Z");
    await settle();
    expect(host.commands).toEqual(["undo: One two\n"]);
  });

  it("writes to the document while typing goes on without a pause", async () => {
    await open("One\n");
    await typeAtEnd(".editable.paragraph", "");
    await page.keyboard.type("x".repeat(30), { delay: 60 });
    expect(host.edits.length).toBeGreaterThan(0);
  });

  it("starts an empty file with one click, ready to type", async () => {
    await open("");
    await page.locator(".empty-state").getByRole("button", { name: "Heading" }).click();
    await page.keyboard.type("My project");
    await settle();
    expect(host.text).toBe("# My project\n");
  });

  it("adds a block below the one being edited", async () => {
    await open("One\n\nTwo\n");
    await page.locator(".editable.paragraph").first().click();
    await page.evaluate(() => (document.querySelector('.tool[data-tool-type="title"]') as HTMLElement).click());
    await page.keyboard.type("Between");
    await settle();
    expect(host.text).toBe("One\n\n# Between\n\nTwo\n");
  });

  it("shows headings 5 and 6 at their real level", async () => {
    await open("##### Five\n\n###### Six\n");
    expect(await page.locator(".heading-level").nth(0).inputValue()).toBe("5");
    expect(await page.locator(".heading-level").nth(1).inputValue()).toBe("6");
  });

  it("protects what it cannot edit, and lets its Markdown be edited", async () => {
    await open("| a |\n|---|\n| 1 |\n\n- a\n  - b\n");
    expect(await page.locator(".raw-label").allInnerTexts()).toEqual(["Table", "Nested list"]);
    await page.getByRole("button", { name: "Edit Markdown" }).first().click();
    await page.locator('textarea[data-field="source"]').fill("| a |\n|---|\n| 2 |");
    await settle();
    expect(host.text).toBe("| a |\n|---|\n| 2 |\n\n- a\n  - b\n");
  });

  it("holds back an unsafe edit, says so, and recovers", async () => {
    await open("<div>x</div>\n\nEnd\n");
    await page.getByRole("button", { name: "Edit Markdown" }).click();
    await page.locator('textarea[data-field="source"]').fill("<!-- note");
    await settle();
    expect(host.text).toBe("<div>x</div>\n\nEnd\n");
    expect(await page.locator("#notice").isVisible()).toBe(true);
    await page.locator('textarea[data-field="source"]').fill("<!-- note -->");
    await settle();
    expect(host.text).toBe("<!-- note -->\n\nEnd\n");
    expect(await page.locator("#notice").isVisible()).toBe(false);
  });

  it("keeps a blank first line of code", async () => {
    await open("```\n\na\n```\n");
    await typeAtEnd("textarea.code-editor", "b");
    await settle();
    expect(host.text).toBe("```\n\nab\n```\n");
  });

  it("moves and deletes blocks without touching the others", async () => {
    await open("---\na: 1\n---\n\nOne\n\n- a\n  - b\n");
    await page.locator('[data-action="moveUp"][data-index="1"]').click({ force: true });
    await settle();
    expect(host.edits).toHaveLength(0);
    await page.locator('[data-action="moveDown"][data-index="1"]').click({ force: true });
    await settle();
    expect(host.text).toBe("---\na: 1\n---\n\n- a\n  - b\n\nOne\n");
    await page.locator('[data-action="deleteBlock"][data-index="2"]').click({ force: true });
    await settle();
    expect(host.text).toBe("---\na: 1\n---\n\n- a\n  - b\n");
  });
});
