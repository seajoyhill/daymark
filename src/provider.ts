import * as vscode from 'vscode';
import { GistJournal, parsePath } from './gist';

export const scheme = 'daymark-gist';

export class GistProvider implements vscode.FileSystemProvider {
  private changes = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changes.event;
  private originals = new Map<string, { text: string; modified: number }>();

  constructor(private journal: () => Promise<GistJournal>) {}

  dispose() { this.changes.dispose(); }
  watch() { return new vscode.Disposable(() => {}); }
  forget(uri: vscode.Uri) { this.originals.delete(uri.path); }

  private async read(uri: vscode.Uri) {
    try {
      if (uri.authority || uri.query || uri.fragment) throw new Error('无效的日记地址。');
      parsePath(uri.path);
    } catch { throw vscode.FileSystemError.FileNotFound(uri); }
    return (await this.journal()).read(uri.path);
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const data = this.originals.get(uri.path) ?? await this.read(uri);
    return { type: vscode.FileType.File, ctime: 0, mtime: data.modified, size: Buffer.byteLength(data.text) };
  }

  async readFile(uri: vscode.Uri) {
    const data = await this.read(uri);
    // Background reads (e.g. a diff) must not move the base of an unsaved edit.
    if (!vscode.workspace.textDocuments.some(d => d.uri.toString() === uri.toString() && d.isDirty)) {
      this.originals.set(uri.path, data);
    }
    return Buffer.from(data.text);
  }

  async writeFile(uri: vscode.Uri, bytes: Uint8Array, options: { create: boolean; overwrite: boolean }) {
    if (!options.overwrite) throw vscode.FileSystemError.FileExists(uri);
    const original = this.originals.get(uri.path);
    if (!original || uri.authority || uri.query || uri.fragment) {
      throw vscode.FileSystemError.NoPermissions('请先从日历打开日记。');
    }
    const text = Buffer.from(bytes).toString('utf8');
    try {
      await (await this.journal()).save(uri.path, text, original.text);
    } catch (err) {
      throw vscode.FileSystemError.Unavailable((err as Error).message);
    }
    this.originals.set(uri.path, { text, modified: Date.now() });
    this.changes.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }

  readDirectory(): [string, vscode.FileType][] { return []; }
  createDirectory(): never { throw vscode.FileSystemError.NoPermissions(); }
  delete(): never { throw vscode.FileSystemError.NoPermissions(); }
  rename(): never { throw vscode.FileSystemError.NoPermissions(); }
}
