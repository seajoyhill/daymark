const vscode = acquireVsCodeApi();
const main = document.querySelector('main');
const send = (type, data = {}) => vscode.postMessage({ type, ...data });

main.innerHTML = `
  <header>
    <button id="date" title="按日期打开日记"></button>
    <button id="prev" title="上个月" aria-label="上个月"><svg viewBox="0 0 16 16"><path d="m10 3-5 5 5 5"/></svg></button>
    <button id="today" title="回到本月">今天</button>
    <button id="next" title="下个月" aria-label="下个月"><svg viewBox="0 0 16 16"><path d="m6 3 5 5-5 5"/></svg></button>
  </header>
  <div class="grid" id="week"></div>
  <div class="grid" id="days" role="group" aria-label="选择日期"></div>
  <div id="status" role="status"></div>
  <footer>
    <button id="storage" aria-label="切换日记存储位置">
      <svg id="folder" viewBox="0 0 20 20"><path d="M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 8h16"/></svg>
      <svg id="cloud" viewBox="0 0 20 20"><path d="M5 15a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6 1 3.5 3.5 0 1 1 .4 7z"/></svg>
      <span></span>
      <svg viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    <button id="write" title="打开或新建今日日记"><svg viewBox="0 0 20 20"><path d="m3 17 1-5 10-10 4 4L8 16zM12 4l4 4"/></svg>写今天</button>
  </footer>`;

const get = id => document.getElementById(id);
let state;
let focusDay;

function shift(offset) {
  const date = new Date(state.month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + offset);
  const year = date.getUTCFullYear();
  if (year >= 1000 && year <= 9999) send('month', { month: date.toISOString().slice(0, 7) });
}
get('prev').onclick = () => shift(-1);
get('next').onclick = () => shift(1);
get('today').onclick = () => send('month', { month: state.today.slice(0, 7) });
get('write').onclick = () => send('openToday');
get('storage').onclick = () => send('storage');
get('date').onclick = () => send('openDate');

function render(data) {
  const { month, today, selected, start, words, counts, useGist, location, busy, error } = data;
  const [y, m] = month.split('-').map(Number);
  get('date').textContent = y + '年 ' + m + '月';
  const week = get('week');
  week.replaceChildren();
  for (let i = 0; i < 7; i++) {
    const label = document.createElement('span');
    label.textContent = '日一二三四五六'[(start + i) % 7];
    week.append(label);
  }
  const first = Date.UTC(y, m - 1, 1);
  const offset = (new Date(first).getUTCDay() - start + 7) % 7;
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = get('days');
  const focused = focusDay || document.activeElement.dataset.day;
  days.replaceChildren();
  for (let i = -offset; i < Math.ceil((total + offset) / 7) * 7 - offset; i++) {
    const date = new Date(first + i * 86400000);
    const day = date.toISOString().slice(0, 10);
    const btn = document.createElement('button');
    const outside = i < 0 || i >= total;
    const count = counts[day];
    btn.dataset.day = day;
    btn.textContent = date.getUTCDate();
    btn.classList.toggle('other', outside);
    if (day === today) btn.setAttribute('aria-current', 'date');
    if (day === selected) btn.classList.add('selected');
    const info = outside || busy || error ? '打开日记' :
      count === undefined ? '新建日记' : '打开日记，约 ' + count + ' 字';
    btn.title = day + ' · ' + info;
    btn.setAttribute('aria-label', btn.title);
    if (count !== undefined) {
      const dots = document.createElement('span');
      const size = words ? Math.max(1, Math.min(5, Math.ceil(count / words))) : 1;
      for (let j = 0; j < size; j++) dots.append(document.createElement('i'));
      btn.append(dots);
    }
    btn.onclick = () => send('open', { day });
    days.append(btn);
  }
  if (focused) days.querySelector('[data-day="' + focused + '"]')?.focus();
  focusDay = undefined;
  get('storage').querySelector('span').textContent = useGist ? 'GitHub Gist' :
    location.split(/[\\/]/).filter(Boolean).pop() || location;
  get('storage').title = location + ' · 切换存储位置';
  get('folder').toggleAttribute('hidden', useGist);
  get('cloud').toggleAttribute('hidden', !useGist);
  get('status').textContent = error || (busy && !Object.keys(counts).length ? '正在读取 Gist…' : '');
  get('status').classList.toggle('error', !!error);
}

get('days').addEventListener('keydown', event => {
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
  if (!delta) return;
  event.preventDefault();
  const next = new Date(Date.parse(event.target.dataset.day) + delta * 86400000);
  const day = next.toISOString().slice(0, 10);
  const target = get('days').querySelector('[data-day="' + day + '"]');
  if (target) target.focus();
  else {
    focusDay = day;
    send('month', { month: day.slice(0, 7) });
  }
});
window.addEventListener('message', event => {
  const next = event.data;
  if (next.busy && state?.useGist && state.month === next.month) next.counts = state.counts;
  state = next;
  render(state);
});
send('refresh');
