// Drives a real VS Code window with keyboard input. Usage: npm run test:vscode
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { _electron } from "playwright-core";

const executablePath = await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? "stable");
const dir = mkdtempSync(join(tmpdir(), "readme-maker-"));
const file = join(dir, "README.md");
const rest = "\n\n- a\n  - b\n\n1. x\n\n   ```bash\n   npm i\n   ```\n\nEnd\n";
writeFileSync(file, `# Title${rest}`);

// Markdown files open straight in Readme Maker, so the test does not depend on the command palette.
mkdirSync(join(dir, "user", "User"), { recursive: true });
writeFileSync(join(dir, "user", "User", "settings.json"), JSON.stringify({
  "workbench.editorAssociations": { "*.md": "readmeMaker.wysiwygReadme" },
  "workbench.startupEditor": "none",
  "chat.disableAIFeatures": true,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none"
}));

const app = await _electron.launch({
  executablePath,
  args: ["--no-sandbox", "--disable-gpu", "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes",
    `--extensionDevelopmentPath=${resolve(import.meta.dirname, "../..")}`,
    `--user-data-dir=${join(dir, "user")}`, `--extensions-dir=${join(dir, "extensions")}`, file]
});
const page = await app.firstWindow();
const sidebar = await page.locator(".sidebar").first().isVisible().catch(() => false);
const mod = process.platform === "darwin" ? "Meta" : "Control";
const until = async (label, check) => {
  for (let i = 0; i < 120; i += 1) {
    if (await check()) {
      console.log(`ok - ${label}`);
      return;
    }
    await page.waitForTimeout(250);
  }
  assert.fail(`${label}\n--- file ---\n${readFileSync(file, "utf8")}`);
};
const onDisk = (text) => () => readFileSync(file, "utf8") === text;

try {
  let editor;
  await until("the editor opens", async () => {
    for (const frame of page.frames()) {
      if (await frame.locator(".ProseMirror h1").count().catch(() => 0)) {
        editor = frame;
        return true;
      }
    }
    return false;
  });

  const heading = editor.locator(".ProseMirror h1");
  const save = () => page.keyboard.press(`${mod}+S`);
  // ProseMirror restores the caret of a click for a few milliseconds, faster than anyone presses a key.
  const click = async (target) => {
    await target.click();
    await page.waitForTimeout(250);
  };

  const selectHeading = async () => {
    await heading.click({ clickCount: 3 });
    await page.waitForTimeout(250);
  };

  await click(heading);
  await page.keyboard.press("End");
  await page.keyboard.type(" one");
  await save();
  await until("saving right after typing keeps the last keystrokes and the rest of the file", onDisk(`# Title one${rest}`));

  await page.waitForTimeout(500);
  await page.keyboard.press(`${mod}+Z`);
  await page.waitForTimeout(500);
  await save();
  await until("undo brings the heading back and leaves the rest alone", onDisk(`# Title${rest}`));

  // Long enough to be written to the file many times while typing goes on.
  const long = " again, typed without a pause so that every write overlaps with new input";
  await page.keyboard.type(long, { delay: 35 });
  await save();
  await until("typing goes on where undo left the caret, and no character is lost", onDisk(`# Title${long}${rest}`));

  await selectHeading();
  await page.keyboard.type("Final one");
  await page.waitForTimeout(500);
  await page.keyboard.type(" two");
  await page.keyboard.press(`${mod}+Z`);
  await until("undo right after typing takes back only the last input", async () => (await heading.innerText()) === "Final one");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+Z" : "Control+Y");
  await until("redo brings it back", async () => (await heading.innerText()) === "Final one two");
  assert.equal(await page.locator(".notification-toast").count(), 0, "no conflict warning");

  await selectHeading();
  await page.keyboard.press(`${mod}+B`);
  await save();
  await until("Ctrl+B makes text bold", onDisk(`# **Final one two**${rest}`));
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".sidebar").first().isVisible().catch(() => false), sidebar,
    "VS Code does not toggle its side bar for Ctrl+B");

  // Korean composition through Chromium's input method interface, syllable by syllable.
  const ime = await page.context().newCDPSession(editor).catch(() => page.context().newCDPSession(page));
  const compose = async (...steps) => {
    for (const text of steps) {
      await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await page.waitForTimeout(25);
    }
  };
  const commit = (text) => ime.send("Input.insertText", { text });
  await selectHeading();
  await page.keyboard.press(`${mod}+B`);
  await compose("ㅎ", "하", "한");
  await save();
  await until("saving while a syllable is being composed includes it", onDisk(`# 한${rest}`));
  await commit("한");
  for (const steps of [["ㄱ", "그", "글"], ["ㅇ", "이", "입"], ["ㄹ", "려", "력"]]) {
    await compose(...steps);
    await commit(steps.at(-1));
  }
  await save();
  await until("continuous Korean input and an immediate save keep every syllable", onDisk(`# 한글입력${rest}`));

  await page.keyboard.press("Enter");
  for (const steps of [["ㅅ", "소"], ["ㄱ", "개"]]) {
    await compose(...steps);
    await commit(steps.at(-1));
  }
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await compose("ㅍ", "표");
  await commit("표");
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await compose("ㄱ", "가");
  await commit("가");
  await save();
  await until("a paragraph and a table are added in Korean without any Markdown", () =>
    readFileSync(file, "utf8").startsWith("# 한글입력\n\n소개\n\n| 가") && readFileSync(file, "utf8").endsWith(rest));

  const before = readFileSync(file, "utf8");
  writeFileSync(file, `${before}\nOutside\n`);
  await until("a change on disk shows up", async () =>
    (await editor.locator(".ProseMirror > p").allInnerTexts()).includes("Outside"));
  await click(heading);
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await save();
  await until("editing goes on after an outside change", onDisk(`${before.replace("한글입력", "한글입력!")}\nOutside\n`));

  await page.getByRole("button", { name: /Show Markdown Source/ }).first().click();
  await until("the title bar button shows the Markdown source", async () =>
    (await page.locator(".monaco-editor .view-lines").count()) > 0);
  await page.getByRole("button", { name: /Edit with Readme Maker/ }).first().click();
  await until("and leads back to the editor", async () => {
    for (const frame of page.frames()) {
      if (await frame.locator(".ProseMirror h1").isVisible().catch(() => false)) {
        return true;
      }
    }
    return false;
  });
} catch (error) {
  await page.screenshot({ path: "vscode-failure.png" }).catch(() => undefined);
  throw error;
} finally {
  await app.close();
}
