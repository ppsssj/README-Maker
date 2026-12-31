// Drives a real VS Code window: open, type, save, undo. Usage: npm run test:vscode
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { _electron } from "playwright-core";

const executablePath = await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? "stable");
const dir = mkdtempSync(join(tmpdir(), "readme-maker-"));
const file = join(dir, "README.md");
const rest = "\n\n- a\n  - b\n\n1. x\n\n   ```bash\n   npm i\n   ```\n\nEnd\n";
writeFileSync(file, `# Title${rest}`);

const app = await _electron.launch({
  executablePath,
  args: ["--no-sandbox", "--disable-gpu", "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes",
    `--extensionDevelopmentPath=${resolve(import.meta.dirname, "../..")}`,
    `--user-data-dir=${join(dir, "user")}`, `--extensions-dir=${join(dir, "extensions")}`, file]
});
const page = await app.firstWindow();
const mod = process.platform === "darwin" ? "Meta" : "Control";
const until = async (label, check) => {
  for (let i = 0; i < 60; i += 1) {
    if (await check()) {
      console.log(`ok - ${label}`);
      return;
    }
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: "vscode-failure.png" });
  assert.fail(`${label}\n--- file ---\n${readFileSync(file, "utf8")}`);
};
const onDisk = (text) => () => readFileSync(file, "utf8") === text;

try {
  await page.locator(".monaco-editor .view-lines").first().waitFor({ timeout: 60_000 });
  await page.keyboard.press("F1");
  await page.keyboard.type("Readme Maker: Open WYSIWYG");
  await page.locator(".quick-input-list .monaco-list-row", { hasText: "Readme Maker" }).first().click();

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
  await until("undo and save leave the rest of the file alone", () => {
    const text = readFileSync(file, "utf8");
    return text !== `# Title one${rest}` && text.endsWith(rest);
  });
  console.log("heading after undo:", JSON.stringify(readFileSync(file, "utf8").split("\n")[0]));

  await heading.click();
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.type("Final");
  await page.keyboard.press(`${mod}+S`);
  await until("editing goes on after undo", onDisk(`# Final${rest}`));
} finally {
  await app.close();
}
