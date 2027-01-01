import * as path from "path";
import * as vscode from "vscode";
import { type EditedBlock, minimalEdit } from "./markdown";
import { DocumentSync } from "./sync";
import { getEditorHtml } from "./webview";

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("readmeMaker.openWysiwyg", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== "markdown") {
        void vscode.window.showWarningMessage("Readme Maker: open a Markdown file first.");
        return;
      }

      await vscode.commands.executeCommand(
        "vscode.openWith",
        editor.document.uri,
        ReadmeWysiwygEditorProvider.viewType,
        vscode.ViewColumn.Beside
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("readmeMaker.showEditor", (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) {
        void vscode.commands.executeCommand("vscode.openWith", target, ReadmeWysiwygEditorProvider.viewType);
      }
    }),
    vscode.commands.registerCommand("readmeMaker.showSource", () => {
      ReadmeWysiwygEditorProvider.active?.showSource();
    }),
    vscode.commands.registerCommand("readmeMaker.showPreview", () => {
      ReadmeWysiwygEditorProvider.active?.showPreview();
    })
  );

  context.subscriptions.push(ReadmeWysiwygEditorProvider.register(context));
}

export function deactivate(): void {}

class ReadmeWysiwygEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = "readmeMaker.wysiwygReadme";

  /** The editor tab in front, for the buttons in the title bar. */
  public static active: { showSource(): void; showPreview(): void } | undefined;

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    const provider = new ReadmeWysiwygEditorProvider();

    return vscode.window.registerCustomEditorProvider(ReadmeWysiwygEditorProvider.viewType, provider, {
      webviewOptions: {
        retainContextWhenHidden: true
      },
      supportsMultipleEditorsPerDocument: false
    });
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel
  ): Promise<void> {
    const resourceRoot = vscode.workspace.getWorkspaceFolder(document.uri)?.uri ?? vscode.Uri.file(path.dirname(document.uri.fsPath));
    const extensionRoot = vscode.Uri.file(path.resolve(__dirname, ".."));

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [resourceRoot, extensionRoot]
    };

    webviewPanel.webview.html = getEditorHtml(webviewPanel.webview, extensionRoot);

    const sync = new DocumentSync(getText(document));
    let messageQueue: Promise<void> = Promise.resolve();
    let nextFlushId = 1;
    const pendingFlushes = new Map<number, (message: EditorMessage | undefined) => void>();

    const folderUrl = (folder: vscode.Uri): string => `${webviewPanel.webview.asWebviewUri(folder).toString().replace(/\/$/, "")}/`;
    const updateWebview = (history = false): void => {
      void webviewPanel.webview.postMessage({
        type: "setDocument",
        ...sync.open(getText(document)),
        documentBase: folderUrl(vscode.Uri.file(path.dirname(document.uri.fsPath))),
        rootBase: folderUrl(resourceRoot),
        history
      });
    };

    const controls = {
      showSource: (): void => { void webviewPanel.webview.postMessage({ type: "whereAmI" }); },
      showPreview: (): void => { void vscode.commands.executeCommand("markdown.showPreviewToSide", document.uri); }
    };
    const trackActive = (): void => {
      if (webviewPanel.active) {
        ReadmeWysiwygEditorProvider.active = controls;
      }
    };
    trackActive();
    webviewPanel.onDidChangeViewState(trackActive);

    /** Works out the new file text, telling the user when an edit cannot be written safely. */
    const resolveEdit = (message: EditorMessage): string | undefined => {
      const result = sync.resolve(message.revision, (message.blocks ?? []).filter(isEditedBlock), getText(document));

      if (result.status === "ok") {
        void webviewPanel.webview.postMessage({ type: "saveState", blocked: false });
        return result.text;
      }

      if (result.status === "unsafe") {
        void webviewPanel.webview.postMessage({ type: "saveState", blocked: true });
      }

      if (result.status === "conflict") {
        void vscode.window
          .showWarningMessage(
            "Readme Maker: the same part of this file was changed elsewhere, so your last edit was not applied.",
            "Copy my version"
          )
          .then((choice) => {
            if (choice) {
              void vscode.env.clipboard.writeText(result.mine);
            }
          });
      }

      return undefined;
    };

    const requestFlush = (): Promise<EditorMessage | undefined> => {
      const requestId = nextFlushId;
      nextFlushId += 1;

      return new Promise((resolve) => {
        const finish = (message: EditorMessage | undefined): void => {
          clearTimeout(timer);
          pendingFlushes.delete(requestId);
          resolve(message);
        };
        const timer = setTimeout(() => finish(undefined), FLUSH_TIMEOUT_MS);
        pendingFlushes.set(requestId, finish);
        void webviewPanel.webview.postMessage({ type: "flush", requestId });
      });
    };

    const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== document.uri.toString() || event.contentChanges.length === 0) {
        return;
      }

      if (!sync.isOwnChange(getText(event.document))) {
        updateWebview(event.reason !== undefined);
      }
    });

    // Typing reaches the document after a short delay. Without this, saving right
    // after a keystroke (or while composing Korean text) would miss the last input.
    const willSaveSubscription = vscode.workspace.onWillSaveTextDocument((event) => {
      if (event.document.uri.toString() !== document.uri.toString()) {
        return;
      }

      event.waitUntil(
        requestFlush().then((message) => {
          const text = message?.pending ? resolveEdit(message) : undefined;
          const edit = text === undefined ? undefined : toDocumentEdit(document, text);
          if (text === undefined || !edit) {
            return [];
          }
          sync.expect(text);
          return [vscode.TextEdit.replace(edit.range, edit.text)];
        })
      );
    });

    const handleMessage = async (message: EditorMessage): Promise<void> => {
      if (message.type === "ready") {
        updateWebview();
        return;
      }

      if (message.type === "copyMarkdown") {
        await vscode.env.clipboard.writeText(document.getText());
        void vscode.window.setStatusBarMessage("Readme Maker: Markdown copied.", 2000);
        return;
      }

      if (message.type === "applyBlocks") {
        const text = resolveEdit(message);
        const edit = text === undefined ? undefined : toDocumentEdit(document, text);
        if (text === undefined || !edit) {
          return;
        }

        sync.expect(text);
        const workspaceEdit = new vscode.WorkspaceEdit();
        workspaceEdit.replace(document.uri, edit.range, edit.text);
        if (!(await vscode.workspace.applyEdit(workspaceEdit))) {
          sync.expect(getText(document));
          void webviewPanel.webview.postMessage({ type: "saveState", blocked: true });
        } else if (sync.needsReload(message.revision)) {
          updateWebview();
        }
        return;
      }

      if (message.type === "importImageFile") {
        if (!isImageImportMessage(message)) {
          return;
        }

        try {
          const imageAsset = await importImageAsset(document, message.fileName, message.dataUrl);
          await webviewPanel.webview.postMessage({
            type: "imageImported",
            blockId: message.blockId,
            url: imageAsset.markdownPath,
            previewUrl: webviewPanel.webview.asWebviewUri(imageAsset.fileUri).toString()
          });
          void vscode.window.setStatusBarMessage(`Readme Maker: Imported ${path.basename(imageAsset.fileUri.fsPath)}.`, 2000);
        } catch (error) {
          const detail = error instanceof Error ? error.message : "Unknown error";
          void vscode.window.showErrorMessage(`Readme Maker: failed to import image. ${detail}`);
        }
        return;
      }

      if (message.type === "openSource") {
        const line = sync.lineOf(message.blockId);
        const selection = line === undefined ? undefined : new vscode.Range(line, 0, line, 0);
        await vscode.commands.executeCommand("vscode.openWith", document.uri, "default", {
          viewColumn: webviewPanel.viewColumn, selection
        });
        return;
      }

      if (message.type === "undo" || message.type === "redo") {
        await vscode.commands.executeCommand(message.type);
        return;
      }

      if (message.type === "openLink" && /^(?:https?|mailto):/i.test(message.url ?? "")) {
        await vscode.env.openExternal(vscode.Uri.parse(message.url ?? ""));
      }
    };

    const messageSubscription = webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
      if (!isEditorMessage(message)) {
        return;
      }

      // Answered outside the queue: a save may be waiting for it.
      if (message.type === "flushResult") {
        pendingFlushes.get(message.requestId ?? -1)?.(message);
        return;
      }

      messageQueue = messageQueue.then(() => handleMessage(message)).catch((error: unknown) => {
        console.error("Readme Maker:", error);
      });
    });

    webviewPanel.onDidDispose(() => {
      if (ReadmeWysiwygEditorProvider.active === controls) {
        ReadmeWysiwygEditorProvider.active = undefined;
      }
      changeDocumentSubscription.dispose();
      willSaveSubscription.dispose();
      messageSubscription.dispose();
      pendingFlushes.forEach((finish) => finish(undefined));
    });
  }
}

interface EditorMessage {
  type: string;
  blocks?: unknown[];
  revision?: number;
  requestId?: number;
  pending?: boolean;
  blockId?: string;
  url?: string;
}

const FLUSH_TIMEOUT_MS = 500;

function getText(document: vscode.TextDocument): string {
  return document.getText().replace(/\r\n?/g, "\n");
}

/** Only the changed characters are replaced, so undo steps and other cursors survive. */
function toDocumentEdit(
  document: vscode.TextDocument,
  nextText: string
): { range: vscode.Range; text: string } | undefined {
  const currentText = getText(document);
  const edit = minimalEdit(currentText, nextText);
  if (!edit) {
    return undefined;
  }

  // Line and column are the same whether the file uses LF or CRLF.
  const position = (offset: number): vscode.Position => {
    const lines = currentText.slice(0, offset).split("\n");
    return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
  };
  const text = document.eol === vscode.EndOfLine.CRLF ? edit.text.replace(/\n/g, "\r\n") : edit.text;
  return { range: new vscode.Range(position(edit.start), position(edit.end)), text };
}

async function importImageAsset(
  document: vscode.TextDocument,
  fileName: string,
  dataUrl: string
): Promise<{ fileUri: vscode.Uri; markdownPath: string }> {
  const targetDirectory = vscode.Uri.joinPath(vscode.Uri.file(path.dirname(document.uri.fsPath)), "assets");
  await vscode.workspace.fs.createDirectory(targetDirectory);

  const extension = getImageExtension(fileName, dataUrl);
  const baseName = sanitizeFileName(path.basename(fileName, path.extname(fileName)) || "image");
  const fileUri = await getUniqueFileUri(targetDirectory, baseName, extension);
  await vscode.workspace.fs.writeFile(fileUri, decodeDataUrl(dataUrl));

  return {
    fileUri,
    markdownPath: path.relative(path.dirname(document.uri.fsPath), fileUri.fsPath).replace(/\\/g, "/")
  };
}

function getImageExtension(fileName: string, dataUrl: string): string {
  const existingExtension = path.extname(fileName).toLowerCase();
  if (existingExtension) {
    return existingExtension;
  }

  const mimeMatch = dataUrl.match(/^data:([^;]+);base64,/i);
  const mime = mimeMatch?.[1].toLowerCase() ?? "";
  if (mime === "image/jpeg") {
    return ".jpg";
  }
  if (mime === "image/svg+xml") {
    return ".svg";
  }
  if (mime.startsWith("image/")) {
    return "." + mime.slice("image/".length);
  }

  return ".png";
}

function sanitizeFileName(value: string): string {
  const sanitized = value
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return sanitized || "image";
}

async function getUniqueFileUri(directory: vscode.Uri, baseName: string, extension: string): Promise<vscode.Uri> {
  let index = 0;

  while (true) {
    const suffix = index === 0 ? "" : `-${index}`;
    const candidate = vscode.Uri.joinPath(directory, `${baseName}${suffix}${extension}`);
    try {
      await vscode.workspace.fs.stat(candidate);
      index += 1;
    } catch {
      return candidate;
    }
  }
}

function decodeDataUrl(dataUrl: string): Uint8Array {
  const match = dataUrl.match(/^data:[^;]+;base64,(.+)$/i);
  if (!match) {
    throw new Error("Invalid image payload.");
  }

  return Uint8Array.from(Buffer.from(match[1], "base64"));
}

function isEditorMessage(value: unknown): value is EditorMessage {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

function isImageImportMessage(value: unknown): value is {
  type: "importImageFile";
  blockId: string;
  fileName: string;
  dataUrl: string;
} {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const message = value as {
    type?: unknown;
    blockId?: unknown;
    fileName?: unknown;
    dataUrl?: unknown;
  };

  return message.type === "importImageFile" &&
    typeof message.blockId === "string" &&
    typeof message.fileName === "string" &&
    typeof message.dataUrl === "string";
}

function isEditedBlock(value: unknown): value is EditedBlock {
  const block = value as { id?: unknown; type?: unknown; source?: unknown } | null;
  return typeof block?.id === "string" &&
    (block.type === "same" || (block.type === "markdown" && typeof block.source === "string"));
}
