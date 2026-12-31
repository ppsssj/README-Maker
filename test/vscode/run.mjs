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
      if (await frame.locator(".editable.heading").count().catch(() => 0)) {
        editor = frame;
        return true;
      }
    }
    return false;
  });

  const heading = editor.locator(".editable.heading");
  await heading.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" one");
  await page.keyboard.press(`${mod}+S`);
  await until("saving right after typing keeps the last keystrokes and the rest of the file", onDisk(`# Title one${rest}`));

  await page.waitForTimeout(500);
  await page.keyboard.press(`${mod}+Z`);
  await page.waitForTimeout(500);
  await page.keyboard.press(`${mod}+S`);
  await until("undo brings the heading back and leaves the rest alone", onDisk(`# Title${rest}`));

  // Long enough to be written to the file many times while typing goes on.
  const long = " again, typed without a pause so that every write overlaps with new input";
  await heading.click();
  await page.keyboard.press("End");
  await page.keyboard.type(long, { delay: 35 });
  await page.keyboard.press(`${mod}+S`);
  await until("no character is lost while typing after undo", onDisk(`# Title${long}${rest}`));

  // VS Code runs its own "select all" for this key about 50 ms later. Typing in that gap must survive.
  for (const gap of [0, 10, 20, 30, 40, 50, 60, 80]) {
    await heading.click();
    await page.keyboard.press(`${mod}+A`);
    await page.waitForTimeout(gap);
    await page.keyboard.type("Final", { delay: 12 });
    await page.waitForTimeout(300);
    assert.equal(await heading.innerText(), "Final", `typing ${gap} ms after select all`);
  }
  await page.keyboard.press(`${mod}+S`);
  await until("typing right after select all loses nothing", onDisk(`# Final${rest}`));

  await page.keyboard.press("End");
  await page.keyboard.type(" one");
  await page.waitForTimeout(500);
  await page.keyboard.type(" two");
  await page.keyboard.press(`${mod}+Z`);
  await until("undo right after typing takes back only the last input", async () => (await heading.innerText()) === "Final one");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+Z" : "Control+Y");
  await until("redo brings it back", async () => (await heading.innerText()) === "Final one two");
  assert.equal(await page.locator(".notification-toast").count(), 0, "no conflict warning");

  // Korean composition through Chromium's input method interface, syllable by syllable.
  const ime = await page.context().newCDPSession(editor).catch(() => page.context().newCDPSession(page));
  const compose = async (...steps) => {
    for (const text of steps) {
      await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await page.waitForTimeout(25);
    }
  };
  const commit = (text) => ime.send("Input.insertText", { text });
  await heading.click();
  await page.keyboard.press(`${mod}+A`);
  await compose("ㅎ", "하", "한");
  await page.keyboard.press(`${mod}+S`);
  await until("saving while a syllable is being composed includes it", onDisk(`# 한${rest}`));
  await commit("한");
  for (const steps of [["ㄱ", "그", "글"], ["ㅇ", "이", "입"], ["ㄹ", "려", "력"]]) {
    await compose(...steps);
    await commit(steps.at(-1));
  }
  await page.keyboard.press(`${mod}+S`);
  await until("continuous Korean input and an immediate save keep every syllable", onDisk(`# 한글입력${rest}`));

  writeFileSync(file, `# 한글입력${rest}\nOutside\n`);
  await until("a change on disk shows up", async () =>
    (await editor.locator(".editable.paragraph").allInnerTexts()).includes("Outside"));
  await heading.click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press(`${mod}+S`);
  await until("editing goes on after an outside change", onDisk(`# 한글입력!${rest}\nOutside\n`));
} catch (error) {
  await page.screenshot({ path: "vscode-failure.png" }).catch(() => undefined);
  throw error;
} finally {
  await app.close();
}
