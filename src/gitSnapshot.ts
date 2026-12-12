import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { validDay } from './journal';

const execute = promisify(execFile);

// When the REST response omits filenames, inspect the Git tree instead.
// Never check out files, pass an OAuth token to git or log a secret Gist URL.
export async function readSnapshot(url: string, key: string, revision?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'daymark-gist-'));
  const git = async (...args: string[]) => {
    try {
      const result = await execute('git', args, {
        cwd: dir, timeout: 60000, maxBuffer: 2_000_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }
      });
      return result.stdout;
    } catch {
      throw new Error('GitHub 返回的文件列表不完整，无法用 Git 读取完整日记。请检查 Git 和网络后重试。');
    }
  };
  try {
    await git('init', '--bare', '--template=', '.');
    await git('fetch', '--quiet', '--no-tags', '--depth=1', '--', url, 'HEAD');
    const hash = (await git('rev-parse', 'FETCH_HEAD')).trim();
    if (revision && revision !== hash) throw new Error('Gist 版本已变化，请刷新日历后重试。');
    const names = await git('ls-tree', '--name-only', '-z', hash);
    const files: Record<string, { content: string }> = {};
    for (const name of names.split('\0')) {
      if (name.startsWith(key + '-') && name.endsWith('.md') && validDay(name.slice(0, -3))) {
        files[name] = { content: await git('cat-file', 'blob', hash + ':' + name) };
      }
    }
    return files;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
