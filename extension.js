const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const MAX_SHOWN = 5;
const TERMINAL_NAME = 'Claude Code';
const PROFILE_ENV = 'POSITRON_CLAUDE_PROFILE';

function workspaceDir() {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder ? folder.uri.fsPath : os.homedir();
}

function claudeCommand() {
  return vscode.workspace.getConfiguration('positronClaude').get('command', 'claude');
}

// Claude Code stores each project's sessions in
// <config>/projects/<cwd with every non-alphanumeric character replaced by "-">.
function projectSessionDir(cwd) {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
}

function startClaude(args = '') {
  const terminal = vscode.window.createTerminal({ name: TERMINAL_NAME, cwd: workspaceDir() });
  terminal.show();
  terminal.sendText(args ? `${claudeCommand()} ${args}` : claudeCommand());
}

// Read one session file. The title is a /rename title, then the AI title,
// then the last prompt. The search text also holds every prompt.
async function readSession(file) {
  let customTitle;
  let aiTitle;
  let lastPrompt;
  let hasMessages = false;
  const prompts = new Set();

  const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    switch (record.type) {
      case 'custom-title':
        customTitle = record.customTitle || customTitle;
        break;
      case 'ai-title':
        aiTitle = record.aiTitle || aiTitle;
        break;
      case 'last-prompt':
        if (record.lastPrompt) {
          lastPrompt = record.lastPrompt;
          prompts.add(record.lastPrompt);
        }
        break;
      case 'user':
      case 'assistant':
        hasMessages = true;
        break;
    }
  }

  if (!hasMessages) return undefined;
  const title = customTitle || aiTitle || lastPrompt || '(untitled session)';
  return {
    title,
    titleText: title.toLowerCase(),
    promptText: [...prompts].join('\n').toLowerCase(),
  };
}

// Parsed sessions, keyed by file path. An entry is used again while the file mtime is the same.
const sessionCache = new Map();

async function allSessions(cwd) {
  const dir = projectSessionDir(cwd);
  let entries;
  try {
    entries = await fs.promises.readdir(dir);
  } catch {
    return [];
  }

  const sessions = await Promise.all(
    entries
      .filter((name) => name.endsWith('.jsonl'))
      .map(async (name) => {
        const file = path.join(dir, name);
        try {
          const { mtimeMs } = await fs.promises.stat(file);
          let cached = sessionCache.get(file);
          if (!cached || cached.mtimeMs !== mtimeMs) {
            cached = { mtimeMs, info: await readSession(file) };
            sessionCache.set(file, cached);
          }
          if (!cached.info) return undefined;
          return { id: path.basename(name, '.jsonl'), mtime: new Date(mtimeMs), ...cached.info };
        } catch {
          return undefined;
        }
      })
  );
  return sessions.filter(Boolean).sort((a, b) => b.mtime - a.mtime);
}

// Score a session against the query words. A word in the title counts more than
// a word in a prompt. Sessions with no matching word get 0.
function matchScore(session, words) {
  let score = 0;
  for (const word of words) {
    if (session.titleText.includes(word)) score += 3;
    else if (session.promptText.includes(word)) score += 1;
  }
  return score;
}

function searchSessions(sessions, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return sessions.slice(0, MAX_SHOWN);
  return sessions
    .map((session) => ({ session, score: matchScore(session, words) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || b.session.mtime - a.session.mtime)
    .slice(0, MAX_SHOWN)
    .map((m) => m.session);
}

function timeAgo(date) {
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function toItems(sessions) {
  // alwaysShow stops the built-in label filter from hiding matches that are only in a prompt.
  return sessions.map((s) => ({
    label: s.title,
    description: timeAgo(s.mtime),
    detail: s.id,
    id: s.id,
    alwaysShow: true,
  }));
}

async function resumeSession() {
  const picker = vscode.window.createQuickPick();
  picker.placeholder = 'Search all Claude Code sessions for this folder';
  picker.matchOnDetail = false;
  picker.sortByLabel = false;
  picker.busy = true;
  picker.show();

  let sessions = [];
  picker.onDidChangeValue((value) => {
    picker.items = toItems(searchSessions(sessions, value));
  });
  picker.onDidAccept(() => {
    const picked = picker.selectedItems[0];
    picker.hide();
    if (picked) startClaude(`--resume ${picked.id}`);
  });
  picker.onDidHide(() => picker.dispose());

  sessions = await allSessions(workspaceDir());
  picker.busy = false;
  if (sessions.length === 0) {
    picker.placeholder = 'No Claude Code sessions found for this folder';
  }
  picker.items = toItems(searchSessions(sessions, picker.value));
}

// The "Claude Code" terminal profile shows in the "+" dropdown and in its
// "Split Terminal" submenu. The profile opens the default shell, then types the
// Claude command, so the shell stays open after Claude exits.
function registerProfile(context) {
  let pending = 0;

  context.subscriptions.push(
    vscode.window.registerTerminalProfileProvider('positronClaude.profile', {
      provideTerminalProfile() {
        pending += 1;
        return new vscode.TerminalProfile({
          name: TERMINAL_NAME,
          cwd: workspaceDir(),
          env: { [PROFILE_ENV]: '1' },
        });
      },
    }),
    // Only terminals that this provider just made get the command. This stops a
    // terminal that is restored on window reload from getting it again.
    vscode.window.onDidOpenTerminal((terminal) => {
      const env = terminal.creationOptions?.env;
      if (pending > 0 && env && env[PROFILE_ENV] === '1') {
        pending -= 1;
        terminal.sendText(claudeCommand());
      }
    })
  );
}

// The API option `location.parentTerminal` only splits terminals that an extension
// made. The built-in split command splits any active terminal, so give it the
// Claude Code profile. When no terminal is open, open a normal Claude terminal.
function splitClaude(context) {
  if (!vscode.window.activeTerminal) {
    startClaude();
    return;
  }
  return vscode.commands.executeCommand('workbench.action.terminal.split', {
    config: {
      extensionIdentifier: context.extension.id,
      id: 'positronClaude.profile',
      title: TERMINAL_NAME,
    },
  });
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('positronClaude.launch', () => startClaude()),
    vscode.commands.registerCommand('positronClaude.split', () => splitClaude(context)),
    vscode.commands.registerCommand('positronClaude.resume', resumeSession)
  );
  registerProfile(context);
}

function deactivate() {}

module.exports = { activate, deactivate, allSessions, searchSessions };
