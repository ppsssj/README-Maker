import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { composeDocument, mergeTexts, minimalEdit, parseDocument, ReadmeBlock } from "../src/markdown";
import { CASES } from "./cases";

function edit(text: string, change: (blocks: ReadmeBlock[]) => ReadmeBlock[] | void): string {
  const document = parseDocument(text);
  const blocks = structuredClone(document.blocks.map((entry) => entry.block));
  const result = composeDocument(document, change(blocks) ?? blocks);
  if (!result.ok) {
    throw new Error("refused");
  }
  return result.text;
}

const types = (text: string): string[] => parseDocument(text).blocks.map((entry) => entry.block.type);

describe("blocks the user did not touch", () => {
  for (const [name, source] of Object.entries(CASES)) {
    it(`keeps ${name}`, () => {
      const text = `Intro\n\n${source}\n\nOutro\n`;
      expect(edit(text, () => undefined)).toBe(text);
      expect(edit(text, (blocks) => { blocks[0].text = "Changed"; })).toBe(`Changed\n\n${source}\n\nOutro\n`);
      expect(edit(text, (blocks) => { blocks[blocks.length - 1].text = "Changed"; }))
        .toBe(`Intro\n\n${source}\n\nChanged\n`);
    });
  }

  it("keeps front matter, leading and trailing whitespace", () => {
    const text = "---\ntitle: x\ndesc: |\n  a\n\n\n  b\n---\n\n\n# T\n\n\n\nText";
    expect(edit(text, (blocks) => { blocks[1].text = "New"; })).toBe(text.replace("# T", "# New"));
    expect(parseDocument(text).blocks[0].block).toMatchObject({ type: "raw", label: "Front matter", pinned: true });
  });

  it("keeps an unclosed code fence at the end", () => {
    expect(edit("a\n\n```js\nb\n", (blocks) => { blocks[0].text = "c"; })).toBe("c\n\n```js\nb\n");
  });

  // Every README of the installed packages: real files, nothing copied into this repository.
  it("keeps the rest of real READMEs when one block is edited, moved or deleted", { timeout: 120_000 }, () => {
    const root = join(__dirname, "..", "node_modules");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => /readme\.md$/i.test(file));
    expect(files.length).toBeGreaterThan(20);

    for (const file of files) {
      const text = readFileSync(join(root, file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
      const document = parseDocument(text);
      const index = document.blocks.findIndex((entry) => entry.block.type === "paragraph");
      expect(edit(text, () => undefined), file).toBe(text);
      if (index < 0) {
        continue;
      }
      const target = document.blocks[index];
      expect(edit(text, (blocks) => { blocks[index].text += " more"; }), file)
        .toBe(`${text.slice(0, target.start)}${target.source.trim()} more${text.slice(target.end)}`);
    }
  });
});

describe("editing", () => {
  it("changes a heading and keeps its style", () => {
    expect(edit("## A ##\n", (b) => { b[0].text = "B"; })).toBe("## B ##\n");
    expect(edit("A\n---\n", (b) => { b[0].text = "B"; })).toBe("B\n---\n");
    expect(edit("A\n---\n", (b) => { b[0].level = 3; })).toBe("### A\n");
    expect(edit("##### A\n", (b) => { b[0].text = "B"; })).toBe("##### B\n");
  });

  it("changes only the edited list item", () => {
    expect(edit("* a\n* b\n  wraps\n* c\n", (b) => { b[0].items![0] = "x"; })).toBe("* x\n* b\n  wraps\n* c\n");
    expect(edit("- a\n\n- b\n", (b) => { b[0].items!.push("c"); })).toBe("- a\n\n- b\n\n- c\n");
    expect(edit("- a\n- b\n- c\n", (b) => { b[0].items!.splice(1, 1); })).toBe("- a\n- c\n");
  });

  it("renumbers a numbered list, but not one that repeats a number", () => {
    expect(edit("1. a\n2. b\n3. c\n", (b) => { b[0].items!.splice(0, 1); })).toBe("1. b\n2. c\n");
    expect(edit("1. a\n1. b\n", (b) => { b[0].items!.push("c"); })).toBe("1. a\n1. b\n1. c\n");
  });

  it("toggles one checkbox", () => {
    expect(edit("- [X] a\n- [ ] b\n", (b) => { b[0].checklistItems![1].checked = true; })).toBe("- [X] a\n- [x] b\n");
  });

  it("keeps the fence longer than the code it holds", () => {
    const next = edit("```\na\n```\n\n## End\n", (b) => { b[0].code = "a\n```\nb"; });
    expect(next).toBe("````\na\n```\nb\n````\n\n## End\n");
    expect(types(next)).toEqual(["code", "title"]);
  });

  it("keeps code text exactly, including blank lines at both ends", () => {
    const next = edit("```js\nx\n```\n", (b) => { b[0].code = "\n  a\n\n"; });
    expect(parseDocument(next).blocks[0].block.code).toBe("\n  a\n\n");
  });

  it("keeps an image title and quotes paths with spaces", () => {
    expect(edit('![a](b.png "T")\n', (b) => { b[0].alt = "c"; })).toBe('![c](b.png "T")\n');
    expect(edit("![a](b.png)\n", (b) => { b[0].url = "my image.png"; })).toBe("![a](<my image.png>)\n");
  });

  it("edits a protected block as Markdown", () => {
    expect(edit("- a\n  - b\n\nEnd\n", (b) => { b[0].source = "- a\n  - c\n"; })).toBe("- a\n  - c\n\nEnd\n");
  });

  it("starts a new file", () => {
    expect(edit("", () => [{ id: "n", type: "title", level: 1, text: "Hi" }])).toBe("# Hi\n");
  });
});

describe("edits that would reach into other blocks", () => {
  it("writes block syntax typed into a paragraph as text when it would swallow the rest", () => {
    const text = "One\n\nTwo\n\n- a\n- b\n\nEnd\n";
    expect(edit(text, (b) => { b[0].text = "```"; })).toBe("\\```\n\nTwo\n\n- a\n- b\n\nEnd\n");
    expect(edit(text, (b) => { b[0].text = "<!-- x"; })).toBe("\\<!-- x\n\nTwo\n\n- a\n- b\n\nEnd\n");
    expect(edit(text, (b) => { b[1].text = "- x"; })).toBe("One\n\n\\- x\n\n- a\n- b\n\nEnd\n");
  });

  it("still lets complete Markdown through", () => {
    expect(edit("One\n\nTwo\n", (b) => { b[0].text = "```js\na\n```"; })).toBe("```js\na\n```\n\nTwo\n");
  });

  it("keeps a new list apart from the list next to it", () => {
    const next = edit("- a\n- b\n", (b) => [...b, { id: "n", type: "list", items: ["c"] }]);
    expect(next).toBe("- a\n- b\n\n* c\n");
    expect(types(next)).toEqual(["list", "list"]);
  });

  it("keeps two lists apart when the text between them is deleted", () => {
    const next = edit("- a\n\nText\n\n- b\n", (b) => [b[0], b[2]]);
    expect(next).toBe("- a\n\n<!-- -->\n\n- b\n");
  });

  it("does not turn the text above into a heading when the first list item is emptied", () => {
    expect(types(edit("Steps:\n- a\n", (b) => { b[1].items![0] = ""; }))[0]).toBe("paragraph");
  });

  it("refuses an edit that cannot be written safely", () => {
    expect(() => edit("<div>x</div>\n\nEnd\n", (b) => { b[0].source = "<!-- open"; })).toThrow("refused");
    expect(() => edit("---\na: 1\n---\n\nText\n", (b) => [b[1], b[0]])).toThrow("refused");
  });
});

describe("text edits", () => {
  it("replaces only what changed", () => {
    expect(minimalEdit("one two three", "one 2 three")).toEqual({ start: 4, end: 7, text: "2" });
    expect(minimalEdit("same", "same")).toBeUndefined();
    expect(minimalEdit("a😀b", "a😁b")).toEqual({ start: 1, end: 3, text: "😁" });
  });

  it("merges changes in different places and reports overlapping ones", () => {
    expect(mergeTexts("a\n\nb\n", "A\n\nb\n", "a\n\nb\n\nc\n")).toBe("A\n\nb\n\nc\n");
    expect(mergeTexts("a\n\nb\n", "a\n\nB\n", "new\n\na\n\nb\n")).toBe("new\n\na\n\nB\n");
    expect(mergeTexts("a\n", "b\n", "c\n")).toBeUndefined();
  });
});
