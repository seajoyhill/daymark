const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { today } = require('../out/journal');
const { GistProvider } = require('../out/provider');

exports.run = async function() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'daymark-'));
  const config = vscode.workspace.getConfiguration('daymark');
  const target = vscode.ConfigurationTarget.Global;
  const before = config.inspect('localFolder').globalValue;
  const mock = { text: '# Original', modified: Date.now() };
  const provider = new GistProvider(async () => ({
    read: async () => ({...mock}),
    save: async (_, text, base) => {
      assert.equal(base, mock.text);
      mock.text = text;
    }
  }));
  const registration = vscode.workspace.registerFileSystemProvider('test-journal', provider);
  try {
    await config.update('localFolder', dir, target);
    assert.equal(vscode.workspace.getConfiguration('daymark').get('localFolder'), dir);
    await vscode.commands.executeCommand('daymark.month.focus');
    await vscode.commands.executeCommand('daymark.openToday');
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor);
    const file = path.join(dir, today() + '.md');
    assert.equal(editor.document.uri.fsPath, file);
    assert.equal(editor.document.languageId, 'markdown');
    assert.equal(editor.document.getText(), '# ' + today() + '\n\n');
    await editor.edit(edit => edit.insert(new vscode.Position(2, 0), '编辑器测试'));
    assert.ok(await editor.document.save());
    await vscode.commands.executeCommand('daymark.openToday');
    assert.match(await fs.readFile(file, 'utf8'), /编辑器测试/);
    const uri = vscode.Uri.parse('test-journal:/abc/2026-12-12.md');
    const doc = await vscode.workspace.openTextDocument(uri);
    const remote = await vscode.window.showTextDocument(doc);
    assert.equal(doc.languageId, 'markdown');
    await remote.edit(edit => edit.insert(new vscode.Position(0, 10), ' changed'));
    assert.ok(await doc.save());
    assert.equal(mock.text, '# Original changed');
    console.log('PASS: sidebar activation, local Markdown open/save, virtual Markdown edit/save');
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await config.update('localFolder', before, target);
    registration.dispose();
    provider.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
};
