import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize } from 'node:path';

export type Counts = Record<string, number>;
export interface Journal {
  month(key: string): Promise<Counts>;
  open(day: string, initial: string): Promise<string>;
}

export function today(now = new Date()): string {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, '0')).join('-');
}

export function validDay(day: string): boolean {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return !isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

export function fileName(day: string): string {
  if (!validDay(day)) throw new Error('日期无效，请使用 YYYY-MM-DD。');
  return day + '.md';
}

export function renderTemplate(day: string, template: string): string {
  fileName(day);
  const weekday = '日一二三四五六'[new Date(day + 'T00:00:00Z').getUTCDay()];
  return template.replaceAll('{{date}}', day).replaceAll('{{weekday}}', '星期' + weekday);
}

// Count Han characters individually, and runs of letters/numbers as words.
export function wordCount(text: string): number {
  return text.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)?.length ?? 0;
}

export function folderPath(value: string): string {
  const path = value.startsWith('~/') ? join(homedir(), value.slice(2)) : value;
  if (!isAbsolute(path)) throw new Error('请为本地日记选择绝对路径。');
  return normalize(path);
}

export class LocalJournal implements Journal {
  constructor(readonly folder: string) {}

  async month(key: string): Promise<Counts> {
    const counts: Counts = {};
    const files = await readdir(this.folder, { withFileTypes: true }).catch(err => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    await Promise.all(files.map(async file => {
      const day = file.name.slice(0, -3);
      if (!file.isFile() || !file.name.endsWith('.md') || !day.startsWith(key + '-') || !validDay(day)) return;
      counts[day] = wordCount(await readFile(join(this.folder, file.name), 'utf8'));
    }));
    return counts;
  }

  async open(day: string, initial: string): Promise<string> {
    const path = join(this.folder, fileName(day));
    await mkdir(this.folder, { recursive: true });
    try {
      await writeFile(path, initial, { flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    return path;
  }
}
