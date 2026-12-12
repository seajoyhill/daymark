import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { basename, dirname } from 'node:path';
import { GistJournal } from './gist';
import { GistProvider, scheme } from './provider';
import { Counts, folderPath, Journal, LocalJournal, renderTemplate, today, validDay } from './journal';

const config = () => vscode.workspace.getConfiguration('daymark');
const localFolder = () => config().get('localFolder', '~/Daily-Notes');
const local = () => new LocalJournal(folderPath(localFolder()));
const message = (err: unknown) => err instanceof Error ? err.message : String(err);

export function activate(context: vscode.ExtensionContext) {
  const { subscriptions, globalState } = context;
  let remote: { account: string; journal: GistJournal } | undefined;
  const isGist = () => globalState.get('storage') === 'gist';

  async function gist(interactive = false) {
    const session = await vscode.authentication.getSession('github', ['gist'],
      interactive ? { createIfNone: true } : { silent: true });
    if (!session) throw new Error('请通过下方存储菜单登录 GitHub。');
    const account = session.account.id;
    if (remote?.account !== account) {
      remote = { account, journal: new GistJournal(async () => {
        const current = await vscode.authentication.getSession('github', ['gist'], { silent: true });
        if (!current || current.account.id !== account) throw new Error('GitHub 账号已变更，请重新连接。');
        return current.accessToken;
      }) };
    }
    return remote.journal;
  }

  const provider = new GistProvider(() => gist());
  subscriptions.push(provider, vscode.workspace.registerFileSystemProvider(scheme, provider, { isCaseSensitive: true }),
    vscode.workspace.onDidCloseTextDocument(doc => {
      if (doc.uri.scheme === scheme) provider.forget(doc.uri);
    }));

  let view: vscode.WebviewView | undefined;
  let month = today().slice(0, 7);
  let selected = today();
  let revision = 0;
  let timer: NodeJS.Timeout | undefined;
  let watcher: vscode.FileSystemWatcher | undefined;

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 250);
  }

  function watchLocal() {
    watcher?.dispose();
    if (isGist()) return;
    try {
      watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(local().folder), '*.md'));
      watcher.onDidCreate(schedule);
      watcher.onDidChange(schedule);
      watcher.onDidDelete(schedule);
    } catch { /* Invalid folder is displayed by refresh. */ }
  }

  async function refresh(reindex = false) {
    const current = ++revision;
    if (!view?.visible) return;
    const useGist = isGist();
    let location: string = useGist ? 'GitHub Gist · Daymark' : localFolder();
    function post(counts: Counts, busy: boolean, error = '') {
      if (current === revision) void view?.webview.postMessage({
        month, selected, today: today(), counts, busy, error, location, useGist,
        start: config().get('weekStart', 1), words: config().get('wordsPerDot', 250)
      });
    }
    try {
      if (useGist) post({}, true);
      else location = local().folder;
      const counts = useGist ? await (await gist()).month(month, reindex) : await local().month(month);
      post(counts, false);
    } catch (err) { post({}, false, message(err)); }
  }

  async function open(day: string) {
    if (!validDay(day)) throw new Error('请使用有效日期，格式为 YYYY-MM-DD。');
    const useGist = isGist();
    const journal: Journal = useGist ? await gist(true) : local();
    const initial = renderTemplate(day, config().get('template', '# {{date}}\n\n'));
    const path = await journal.open(day, initial);
    const uri = useGist ? vscode.Uri.from({ scheme, path }) : vscode.Uri.file(path);
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc, { preview: false });
    selected = day;
    month = day.slice(0, 7);
    schedule();
  }

  async function changeStorage(value: 'local' | 'gist') {
    await globalState.update('storage', value);
    watchLocal();
    await refresh(true);
  }

  async function chooseFolder() {
    const result = await vscode.window.showOpenDialog({
      title: '选择本地日记文件夹', canSelectFiles: false, canSelectFolders: true,
      canSelectMany: false, openLabel: '使用此文件夹', defaultUri: vscode.Uri.file(folderPath('~/'))
    });
    if (!result?.length) return;
    if (result[0].scheme !== 'file') throw new Error('请选择本机文件夹。');
    await config().update('localFolder', result[0].fsPath, vscode.ConfigurationTarget.Global);
    await changeStorage('local');
  }

  async function storage() {
    const item = await vscode.window.showQuickPick([
      { label: '$(folder) 本地 Markdown', description: localFolder(), id: 'local' },
      { label: '$(folder-opened) 选择其他本地文件夹…', id: 'folder' },
      { label: '$(github) GitHub Gist', description: '所有日记共用一个 Secret Gist', id: 'gist' }
    ], { title: '选择日记存储位置', placeHolder: '切换只影响之后打开的日记，已有文件不会迁移' });
    if (!item) return;
    if (item.id === 'folder') return chooseFolder();
    if (item.id === 'local') return changeStorage('local');
    const agree = '连接 GitHub';
    const choice = await vscode.window.showWarningMessage(
      '任何持有 Secret Gist 链接的人都能阅读日记。', {
        modal: true, detail: '插件需要 gist 权限。新日记集中存入「Daymark」，每天一个 Markdown 文件。保存（包括自动保存）会上传修改并保留历史版本。本地日记不会上传。'
      }, agree);
    if (choice !== agree) return;
    await gist(true);
    await changeStorage('gist');
  }

  async function openDate() {
    const day = await vscode.window.showInputBox({
      title: '打开或新建日记', value: selected, prompt: 'YYYY-MM-DD',
      validateInput: value => validDay(value) ? undefined : '请输入有效日期，例如 2026-12-12'
    });
    if (day) await open(day);
  }

  async function run(action: () => Promise<void>) {
    try { await action(); }
    catch (err) { void vscode.window.showErrorMessage('Daymark · ' + message(err)); }
  }

  const actions: Record<string, () => Promise<void>> = {
    openToday: () => open(today()), openDate, refresh: () => refresh(true), folder: chooseFolder, storage
  };
  for (const [id, action] of Object.entries(actions)) {
    subscriptions.push(vscode.commands.registerCommand('daymark.' + id, () => run(action)));
  }

  subscriptions.push(vscode.window.registerWebviewViewProvider('daymark.month', {
    resolveWebviewView(panel) {
      view = panel;
      const root = vscode.Uri.joinPath(context.extensionUri, 'media');
      const web = panel.webview;
      web.options = { enableScripts: true, localResourceRoots: [root] };
      const nonce = randomBytes(16).toString('hex');
      const asset = (file: string) => web.asWebviewUri(vscode.Uri.joinPath(root, file));
      const events = [
        panel.onDidChangeVisibility(() => void refresh()),
        web.onDidReceiveMessage(msg => void run(async () => {
          if (msg?.type === 'month' && typeof msg.month === 'string' && validDay(msg.month + '-01')) {
            month = msg.month;
            await refresh();
          } else if (msg?.type === 'open' && typeof msg.day === 'string') {
            await open(msg.day);
          } else if (Object.hasOwn(actions, msg?.type)) await actions[msg.type]();
        }))
      ];
      panel.onDidDispose(() => {
        if (view === panel) view = undefined;
        events.forEach(event => event.dispose());
      });
      web.html = `<!doctype html><html lang="zh-CN"><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource}; script-src 'nonce-${nonce}'">
        <link rel="stylesheet" href="${asset('daymark.css')}">
        </head><body><main></main><script nonce="${nonce}" src="${asset('daymark.js')}"></script></body></html>`;
    }
  }));

  function isJournal(uri: vscode.Uri) {
    if (isGist()) return uri.scheme === scheme;
    if (uri.scheme !== 'file') return false;
    try { return dirname(uri.fsPath) === local().folder; }
    catch { return false; }
  }

  watchLocal();
  subscriptions.push(
    { dispose() { clearTimeout(timer); watcher?.dispose(); } },
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('daymark')) { watchLocal(); schedule(); }
    }),
    vscode.authentication.onDidChangeSessions(e => {
      if (e.provider.id === 'github') { remote = undefined; if (isGist()) schedule(); }
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (isJournal(doc.uri)) schedule();
    }),
    vscode.window.onDidChangeActiveTextEditor(editor => {
      const uri = editor?.document.uri;
      if (!uri) return;
      const day = basename(uri.path, '.md');
      if (!validDay(day) || !uri.path.endsWith('.md')) return;
      if (!isJournal(uri)) return;
      selected = day;
      month = day.slice(0, 7);
      schedule();
    })
  );
}
