const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GistJournal, parsePath } = require('../out/gist');

function fixture() {
  const gists = [];
  const writes = [];
  let failure;
  const request = async (url, {method, headers, body}) => {
    assert.equal(headers.Authorization, 'Bearer test-only');
    assert.equal(new URL(url).origin, 'https://api.github.com');
    if (failure) return new Response('no', {status:failure});
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/user') return Response.json({id:42});
    if (pathname === '/gists' && method === 'GET') {
      const start = (Number(searchParams.get('page')) - 1) * 100;
      return Response.json(gists.slice(start, start+100).map(g=>({...g, files:{}})));
    }
    const gist = gists.find(g => '/gists/' + g.id === pathname);
    if (method === 'GET') return gist ? Response.json(gist) : new Response('', {status:404});
    const payload = JSON.parse(body);
    writes.push({method, payload});
    if (method === 'POST') {
      assert.equal(pathname, '/gists');
      const created = { ...payload, id:String(gists.length + 1), owner:{id:42}, updated_at:'2026-12-12T00:00:00Z' };
      gists.push(created);
      return Response.json(created, {status:201});
    }
    assert.equal(method, 'PATCH');
    Object.assign(gist.files, payload.files);
    return Response.json(gist);
  };
  const client = snapshot => new GistJournal(async () => 'test-only', request, snapshot);
  return { gists, writes, client, fail: status => { failure = status; } };
}

const day = '2026-12-12';
const name = day + '.md';

test('empty month is read only, concurrent opens create one secret Gist across months', async () => {
  const { client, writes, gists } = fixture();
  const journal = client();
  assert.deepEqual(await journal.month('2026-12'), {});
  assert.equal(writes.length, 0);
  const [path, same] = await Promise.all([
    journal.open(day, 'one'), journal.open(day, 'ignored'), journal.open('2026-12-13', '二')
  ]);
  assert.equal(path, same);
  assert.equal(writes.length, 2);
  assert.equal(gists[0].public, false);
  assert.equal(gists[0].description, 'Daymark');
  assert.equal((await client().read(path)).text, 'one');
  await journal.save(path, 'changed', 'one');
  assert.deepEqual(writes.at(-1).payload, {files:{[name]:{content:'changed'}}});
  assert.deepEqual(await client().month('2026-12'), { [day]:1, '2026-12-13':1 });
  await journal.open('2027-01-01', '');
  assert.equal(gists.length, 1);
  assert.match(gists[0].files['2027-01-01.md'].content, /2027-01-01/);
});

test('reconnect on another device discovers journals beyond page one', async () => {
  const { client, writes, gists } = fixture();
  await client().open(day, 'note');
  gists.unshift(...Array.from({length:100}, (_,i)=>({ id:'a'+i, owner:{id:42}, description:null })));
  assert.equal(await client().open(day, 'ignore'), '/1/' + name);
  assert.equal(writes.length, 1);
});

test('fail closed on conflicts, truncated data, public Gists, account changes and duplicates', async () => {
  const { client, gists, writes } = fixture();
  const journal = client();
  const path = await journal.open(day, 'original');
  const gist = gists[0];
  gist.files[name].content = 'elsewhere';
  await assert.rejects(journal.save(path, 'edit', 'original'), /其他地方/);
  await journal.save(path, 'elsewhere', 'original');
  gist.files[name].truncated = true;
  await assert.rejects(journal.save(path, 'edit', 'elsewhere'), /完整/);
  gist.files[name].truncated = false;
  gist.public = true;
  await assert.rejects(journal.read(path), /公开/);
  await assert.rejects(client().open(day, 'edit'), /公开/);
  gist.public = false;
  gist.owner.id = 55;
  await assert.rejects(journal.save(path, 'edit', 'elsewhere'), /归属/);
  gist.owner.id = 42;
  gists.push({...gist, id:'bbb'});
  await assert.rejects(client().month('2026-12'), /重复/);
  assert.equal(writes.length, 1);
});

test('reject invalid paths and unsafe saves, never create a fallback after API errors', async () => {
  const { client, writes, fail } = fixture();
  const journal = client();
  for (const path of ['/abc/../x.md','/abc/2026-02-29.md','/abc/test.md']) {
    assert.throws(()=>parsePath(path));
  }
  fail(403);
  await assert.rejects(journal.open(day, 'draft'), /403/);
  assert.equal(writes.length, 0);
  fail(0);
  const path = await journal.open(day, 'text');
  await assert.rejects(journal.save(path, '  ', 'text'), /为空/);
  await assert.rejects(journal.save(path, '字'.repeat(350000), 'text'), /1 MB/);
  fail(500);
  await assert.rejects(journal.save(path, 'edit', 'text'), /500/);
  assert.equal(writes.length, 1);
});

test('only the exact journal description is accepted for discovery, read and save', async () => {
  const { client, gists, writes } = fixture();
  const unrelated = { id:'a', description:'Daymark · 2026-12', owner:{id:42},
    public:false, files:{ [name]:{content:'untouched'} } };
  gists.push(unrelated);
  const journal = client();
  assert.deepEqual(await journal.month('2026-12'), {});
  await assert.rejects(journal.read('/a/' + name), /描述/);
  await assert.rejects(journal.save('/a/' + name, 'changed', 'untouched'), /描述/);
  assert.equal(await journal.open(day,'new'), '/2/' + name);
  assert.equal(unrelated.files[name].content, 'untouched');
  assert.deepEqual(writes.map(w => w.method), ['POST']);
  assert.deepEqual(await journal.month('2026-12'), { [day]:1 });
});

test('incomplete REST list never overwrites missing dates, and Git errors block writes', async () => {
  const { client, gists, writes } = fixture();
  await client().open('2025-01-01','first');
  gists[0].truncated = true;
  gists[0].history = [{version:'abc123'}];
  const journal = client(async (url,key,revision) => {
    assert.equal(url, 'https://gist.github.com/1.git');
    assert.equal(key, '2026-12');
    assert.equal(revision, 'abc123');
    return {[name]:{content:'from snapshot'}};
  });
  assert.deepEqual(await journal.month('2026-12'),{[day]:2});
  const path = await journal.open(day, 'no overwrite');
  assert.equal((await journal.read(path)).text, 'from snapshot');
  await assert.rejects(journal.save(path, 'edit', 'different'), /其他地方/);
  await assert.rejects(client(async()=>{throw new Error('Git unavailable')}).open(day,'bad'),/Git unavailable/);
  assert.equal(writes.length,1);
  await journal.save(path, 'edit', 'from snapshot');
  assert.equal(writes.length,2);
});

test('read a real Git snapshot with more than 300 entries and reject stale revisions', async t => {
  const { readSnapshot } = require('../out/gitSnapshot');
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(),'daymark-test-'));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const git = (...args) => execFileSync('git',args,{cwd, encoding:'utf8'});
  git('init','-q','--template=');
  await Promise.all(Array.from({length:301}, (_,i) => {
    const date = new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10);
    return fs.writeFile(path.join(cwd,date+'.md'),'earlier');
  }));
  await fs.writeFile(path.join(cwd,name),'第 302 篇\n');
  git('add','.');
  git('-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','test');
  const head = git('rev-parse','HEAD').trim();
  assert.deepEqual(await readSnapshot(cwd,'2026-12', head),{[name]:{content:'第 302 篇\n'}});
  await assert.rejects(readSnapshot(cwd,'2026-12','old'),/版本已变化/);
});
