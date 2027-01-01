// Packs two versions side by side for a hands-on comparison.
// Usage: node scripts/compare/build.mjs <current git ref> <output folder>
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [ref, target] = process.argv.slice(2);
const root = resolve(import.meta.dirname, "../..");
const out = resolve(target);
const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, commit, label] of [["current", ref, "Readme Maker (기존)"], ["next", "HEAD", "Readme Maker (개선 시험판)"]]) {
  const copy = mkdtempSync(join(tmpdir(), `readme-maker-${name}-`));
  run("git", ["worktree", "add", "--detach", "--force", copy, commit], root);
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"), "junction");
  const manifest = JSON.parse(readFileSync(join(copy, "package.json"), "utf8"));
  manifest.displayName = label;
  manifest.contributes.customEditors[0].displayName = label;
  writeFileSync(join(copy, "package.json"), JSON.stringify(manifest, null, 2));
  run("npx", ["vsce", "package", "--no-dependencies", "-o", `"${join(out, `readme-maker-${name}.vsix`)}"`.replace(/^"|"$/g, process.platform === "win32" ? '"' : "")], copy);
  rmSync(join(copy, "node_modules"), { force: true, recursive: false });
  run("git", ["worktree", "remove", "--force", copy], root);
  cpSync(join(import.meta.dirname, "samples"), join(out, `samples-${name}`), { recursive: true });
}
cpSync(join(import.meta.dirname, "open-current.cmd"), join(out, "open-current.cmd"));
cpSync(join(import.meta.dirname, "open-next.cmd"), join(out, "open-next.cmd"));
