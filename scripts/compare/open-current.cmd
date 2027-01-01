@echo off
setlocal
rem Opens a separate VS Code window. Your own settings and extensions are not touched.
set "HERE=%~dp0"
set "CLI=%VSCODE_CLI%"
if not defined CLI for /f "delims=" %%I in ('where code.cmd 2^>nul') do if not defined CLI set "CLI=%%I"
if not defined CLI if exist "%LOCALAPPDATA%\Programs\Microsoft VS Code\bin\code.cmd" set "CLI=%LOCALAPPDATA%\Programs\Microsoft VS Code\bin\code.cmd"
if not defined CLI if exist "%ProgramFiles%\Microsoft VS Code\bin\code.cmd" set "CLI=%ProgramFiles%\Microsoft VS Code\bin\code.cmd"
if not defined CLI (
  echo VS Code was not found. Install it from https://code.visualstudio.com
  if not defined CI pause
  exit /b 1
)
set "DATA=%TEMP%\readme-maker-current"
if not exist "%DATA%\user\User" mkdir "%DATA%\user\User"
> "%DATA%\user\User\settings.json" echo {"workbench.editorAssociations":{"*.md":"readmeMaker.wysiwygReadme"},"workbench.startupEditor":"none","security.workspace.trust.enabled":false,"readmeMaker.language":"ko"}
call "%CLI%" --user-data-dir "%DATA%\user" --extensions-dir "%DATA%\extensions" --install-extension "%HERE%readme-maker-current.vsix" --force
if errorlevel 1 (
  if not defined CI pause
  exit /b 1
)
call "%CLI%" --user-data-dir "%DATA%\user" --extensions-dir "%DATA%\extensions" --new-window "%HERE%samples-current" "%HERE%samples-current\mixed-README.md"
