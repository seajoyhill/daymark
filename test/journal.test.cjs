const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { fileName, folderPath, LocalJournal, renderTemplate, today, validDay, wordCount } = require('../out/journal');

test('local dates, leap days and template substitutions', () => {
  assert.equal(today(new Date(2026, 11, 1, 0, 15)), '2026-12-01');
  assert.ok(validDay('2024-02-29'));
  for (const bad of ['2026-02-29','2026-04-31','2026-00-30','../2026-10-01','2026-1-1']) {
    assert.throws(() => fileName(bad));
  }
  assert.equal(renderTemplate('2026-12-12', '# {{date}} {{weekday}}'), '# 2026-12-12 星期六');
  assert.equal(wordCount('你好Codex，这是 VS Code!'), 7);
  assert.equal(folderPath('~/Daily-Notes'), path.join(os.homedir(), 'Daily-Notes'));
  assert.throws(() => folderPath('../relative'));
});

test('local storage creates lazily, respects edits and ignores unrelated files', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'journal-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const journal = new LocalJournal(path.join(temp, 'notes'));
  assert.deepEqual(await journal.month('2026-12'), {});
  await assert.rejects(fs.access(journal.folder));
  const day = '2026-12-12';
  const file = await journal.open(day, 'new');
  await fs.writeFile(file, '我的 first note');
  await Promise.all([journal.open(day, 'must not overwrite'), journal.open(day, 'new')]);
  assert.equal(await fs.readFile(file, 'utf8'), '我的 first note');
  await journal.open('2026-12-01', '');
  await journal.open('2027-01-01', 'next month');
  await fs.writeFile(path.join(journal.folder, '2026-12-32.md'), 'bad');
  await fs.writeFile(path.join(journal.folder, '2026-12-03.txt'), 'other');
  assert.deepEqual(await journal.month('2026-12'), { [day]: 4, '2026-12-01': 0 });
});
