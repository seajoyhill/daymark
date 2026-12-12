import { readSnapshot } from './gitSnapshot';
import { Counts, fileName, Journal, validDay, wordCount } from './journal';

interface FileData { content?: string; truncated?: boolean }
interface Gist {
  id: string;
  description: string;
  public: boolean;
  owner: { id: number };
  files: Record<string, FileData>;
  truncated?: boolean;
  history?: { version: string }[];
  updated_at: string;
}
const title = 'Daymark';
const maxSize = 1_000_000;

function checkContent(text: string) {
  if (!text.trim()) throw new Error('Gist 文件不能为空，请至少保留一行文字。');
  if (Buffer.byteLength(text) > maxSize) throw new Error('Gist 日记超过 1 MB，请缩短内容或另存为本地文件。');
}

function content(file: FileData) {
  if (file.truncated || typeof file.content !== 'string') {
    throw new Error('GitHub 未返回完整日记，为防止覆盖，请在 GitHub 上检查文件。');
  }
  return file.content;
}

export function parsePath(path: string) {
  const match = /^\/([0-9a-f]+)\/(\d{4}-\d\d-\d\d)\.md$/.exec(path);
  if (!match) throw new Error('无效的 Gist 日记路径。');
  return { id: match[1], key: match[2].slice(0, 7), name: fileName(match[2]) };
}

export class GistJournal implements Journal {
  private gistId?: string;
  private indexedAt = 0;
  private owner?: number;
  private queue = Promise.resolve();
  private opened?: { path: string; text: string; modified: number; expires: number };
  private lastSnapshot?: { revision: string; key: string; id: string; files: Gist['files'] };

  constructor(private token: () => Promise<string>, private request = fetch, private snapshot = readSnapshot) {}

  private async api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const token = await this.token();
    const res = await this.request('https://api.github.com' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'User-Agent': 'daymark',
        'Content-Type': 'application/json'
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!res.ok) {
      const reason: Record<number, string> = {
        401: '请重新登录 GitHub', 403: '请检查 gist 授权或 API 请求额度',
        404: '找不到日记，请刷新日历', 422: '请检查文件内容或大小', 429: '请求过于频繁，请稍后重试'
      };
      throw new Error(`GitHub Gist (${res.status})，${reason[res.status] ?? '请稍后重试'}。`);
    }
    return res.json() as Promise<T>;
  }

  private async ownerId() {
    return this.owner ??= (await this.api<{ id: number }>('/user')).id;
  }

  private async find(force = false) {
    if (!force && Date.now() - this.indexedAt < 60000) return this.gistId;
    const owner = await this.ownerId();
    let id: string | undefined;
    for (let page = 1; ; page++) {
      const list = await this.api<Gist[]>('/gists?per_page=100&page=' + page);
      for (const gist of list) {
        if (gist.owner?.id !== owner || gist.description !== title) continue;
        if (id || gist.public !== false) {
          this.indexedAt = 0;
          throw new Error(title + ' 重复或已公开，请先在 GitHub 检查。');
        }
        id = gist.id;
      }
      if (list.length < 100) break;
    }
    this.gistId = id;
    this.indexedAt = Date.now();
    return id;
  }

  private async load(id: string, key: string): Promise<Gist> {
    if (!/^[a-f0-9]+$/.test(id)) throw new Error('Gist ID 无效。');
    const gist = await this.api<Gist>('/gists/' + id);
    if (gist.id !== id || gist.public !== false || gist.owner?.id !== await this.ownerId() ||
        gist.description !== title) {
      throw new Error('Gist 已公开、归属或描述变更，已停止读写。');
    }
    if (gist.truncated) {
      // A matching Git commit is immutable. Avoid re-fetching it for every
      // click, but still check the current Gist and its visibility each time.
      const revision = gist.history?.[0]?.version;
      const cached = this.lastSnapshot;
      if (revision && cached?.revision === revision && cached.key === key && cached.id === id) {
        gist.files = cached.files;
      } else {
        gist.files = await this.snapshot('https://gist.github.com/' + id + '.git', key, revision);
        if (revision) this.lastSnapshot = { revision, key, id, files: gist.files };
      }
    }
    return gist;
  }

  async month(key: string, reindex = false): Promise<Counts> {
    const id = await this.find(reindex);
    if (!id) return {};
    const gist = await this.load(id, key);
    const counts: Counts = {};
    for (const [name, file] of Object.entries(gist.files)) {
      const day = name.slice(0, -3);
      if (name.endsWith('.md') && day.startsWith(key + '-') && validDay(day)) {
        counts[day] = wordCount(content(file));
      }
    }
    return counts;
  }

  // Serialize writes, including first-time creation across different months.
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const task = this.queue.then(work);
    this.queue = task.then(() => {}, () => {});
    return task;
  }

  open(day: string, initial: string): Promise<string> {
    return this.serialize(async () => {
      const key = day.slice(0, 7);
      const name = fileName(day);
      const id = await this.find(!this.gistId);
      const current = id ? await this.load(id, key) : undefined;
      if (current?.files[name]) return this.prepare(current, name);
      const text = initial.trim() ? initial : '# ' + day + '\n\n';
      checkContent(text);
      if (id !== this.gistId) throw new Error('Gist 已变化，请刷新后重试。');
      const files = { [name]: { content: text } };
      const result = id
        ? await this.api<Gist>('/gists/' + id, 'PATCH', { files })
        : await this.api<Gist>('/gists', 'POST', { public: false, description: title, files });
      this.gistId = result.id;
      // A successful PATCH may omit the newly created file after the 300th entry.
      if (result.truncated && !result.files[name]) result.files[name] = { content: text };
      return this.prepare(result, name);
    });
  }

  // VS Code calls stat and readFile during the same open. Reuse the response
  // for those calls only. Save checks must always fetch the current version.
  private prepare(gist: Gist, name: string) {
    const path = '/' + gist.id + '/' + name;
    this.opened = {
      path, text: content(gist.files[name]), modified: Date.parse(gist.updated_at), expires: Date.now() + 5000
    };
    return path;
  }

  async read(path: string) {
    if (this.opened?.path === path && Date.now() < this.opened.expires) {
      const { text, modified } = this.opened;
      return { text, modified };
    }
    const { id, key, name } = parsePath(path);
    const gist = await this.load(id, key);
    if (!gist.files[name]) throw new Error('Gist 中已找不到这篇日记。');
    return { text: content(gist.files[name]), modified: Date.parse(gist.updated_at) };
  }

  save(path: string, text: string, original: string): Promise<void> {
    return this.serialize(async () => {
      checkContent(text);
      const { id, key, name } = parsePath(path);
      this.opened = undefined;
      const gist = await this.load(id, key);
      if (!gist.files[name]) throw new Error('Gist 中已找不到这篇日记。');
      const remote = content(gist.files[name]);
      if (remote === text) return;
      if (remote !== original) {
        throw new Error('这篇日记已在其他地方修改。请先另存当前内容，再重新打开并合并。');
      }
      await this.api('/gists/' + id, 'PATCH', { files: { [name]: { content: text } } });
    });
  }
}
