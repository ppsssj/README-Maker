import * as vscode from "vscode";

export function getEditorHtml(webview: vscode.Webview, extensionRoot: vscode.Uri): string {
  const nonce = createNonce();
  const chosen = vscode.workspace.getConfiguration("readmeMaker").get<string>("language", "auto");
  const language = chosen === "auto" ? vscode.env.language : chosen;
  const file = (name: string): string =>
    webview.asWebviewUri(vscode.Uri.joinPath(extensionRoot, "out", name)).toString();

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Readme Maker</title>
  <link rel="stylesheet" href="${file("editor.css")}" />
</head>
<body class="loading">
  <div id="top">
    <div id="toolbar"></div>
    <div id="notice" class="notice" role="status" hidden></div>
  </div>
  <div id="editor"></div>
  <script nonce="${nonce}" src="${file("editor.js")}"></script>
</body>
</html>`;
}

function createNonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: 32 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}
