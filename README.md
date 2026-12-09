# positron-claude

A Positron extension that starts Claude Code from the terminal panel.

It adds two buttons to the right of the terminal **+** button:

- **Claude** starts `claude` in a new terminal in the workspace folder.
- **Resume** shows the 5 most recent Claude Code sessions for the workspace folder.
  - Type to search the titles and prompts of all sessions for the folder.
    The 5 best matches show.
  - Select a session to run `claude --resume <session-id>`.

It also adds a **Claude Code** terminal profile.
The profile shows in the **+** dropdown and in its **Split Terminal** submenu.
Use it to open Claude Code in a split terminal.

To split the active terminal with Claude Code from the keyboard,
push `Cmd+Shift+\` (macOS) or `Ctrl+Shift+\` when the terminal has focus.

## Requirements

- Positron 2026.11 or later (VS Code engine 1.90 or later).
- Claude Code CLI on your `PATH`.

## Install

Build the package with `@vscode/vsce`, then install it into Positron:

```sh
npx @vscode/vsce package
/Applications/Positron.app/Contents/Resources/app/bin/code --install-extension positron-claude-0.1.0.vsix
```

Reload the Positron window after you install.

## Settings

`positronClaude.command` sets the command that starts Claude Code.
The default is `claude`.
