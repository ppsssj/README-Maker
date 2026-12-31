// Drives a real VS Code window: open, type, save, undo. Usage: npm run test:vscode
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

  await heading.click();
  await page.keyboard.press(`${mod}+A`);
  // VS Code also runs its own "select all" for this key, a moment later.
  await page.waitForTimeout(500);
  await page.keyboard.type("Final");
  await page.keyboard.press(`${mod}+S`);
  await until("replacing the whole heading works", onDisk(`# Final${rest}`));
} catch (error) {
  await page.screenshot({ path: "vscode-failure.png" }).catch(() => undefined);
  throw error;
} finally {
  await app.close();
}
