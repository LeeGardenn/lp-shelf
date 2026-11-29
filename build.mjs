// LP Shelf builder: reads the Notion "💿 LP" table and writes index.html + covers/.
// Runs inside GitHub Actions. Needs the NOTION_TOKEN secret. No packages needed (Node 20+).
import fs from 'node:fs/promises';

const DATA_SOURCE_ID = '426b2fee-d8d2-819c-ba0f-000b4094f558'; // 💿 LP
const DATABASE_ID = '426b2feed8d2811db0d7c6258fb3e127';
const STATUS = '💿 소장 중';
const MAIN_PAGE_ID = '426b2feed8d28162977bfb541cf56b03'; // My Space
const TOKEN = process.env.NOTION_TOKEN;

async function notion(path, body, version) {
  const r = await fetch('https://api.notion.com/v1/' + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Notion-Version': version, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${j.code}: ${j.message}`);
  return j;
}

async function queryAll() {
  const filter = { property: '상태', select: { equals: STATUS } };
  const sorts = [{ timestamp: 'created_time', direction: 'ascending' }];
  const tries = [
    ['data_sources/' + DATA_SOURCE_ID + '/query', '2025-09-03'],
    ['databases/' + DATABASE_ID + '/query', '2022-06-28'],
  ];
  let lastErr;
  for (const [path, ver] of tries) {
    try {
      const rows = [];
      let cursor;
      do {
        const j = await notion(path, { filter, sorts, page_size: 100, start_cursor: cursor }, ver);
        rows.push(...j.results);
        cursor = j.has_more ? j.next_cursor : undefined;
      } while (cursor);
      return rows;
    } catch (e) { lastErr = e; console.warn('query failed:', path, e.message); }
  }
  throw lastErr;
}

const text = p => (p?.title || p?.rich_text || []).map(t => t.plain_text).join('').trim();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#c0392b', '#d35400', '#b7950b', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#7f8c8d', '#a04000', '#1f618d'];
const color = s => PALETTE[[...s].reduce((h, c) => (h * 31 + c.codePointAt(0)) >>> 0, 7) % PALETTE.length];

async function main() {
  if (!TOKEN) throw new Error('NOTION_TOKEN secret is missing');
  const rows = await queryAll();
  await fs.mkdir('covers', { recursive: true });
  const keep = new Set();
  const items = [];
  for (const pg of rows) {
    const pr = pg.properties;
    const f = pr['커버']?.files?.[0];
    if (!f) continue; // no cover → not shown on the shelf
    const src = f.type === 'file' ? f.file.url : f.external.url;
    const res = await fetch(src);
    if (!res.ok) { console.warn('cover download failed:', text(pr['앨범명'])); continue; }
    const type = res.headers.get('content-type') || '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
    const name = `${pg.id.replace(/-/g, '')}.${ext}`;
    await fs.writeFile('covers/' + name, Buffer.from(await res.arrayBuffer()));
    keep.add(name);
    const t = text(pr['앨범명']);
    // Open the LP as a centered popup over My Space instead of the plain table page
    const u = `https://www.notion.so/${MAIN_PAGE_ID}?p=${pg.id.replace(/-/g, '')}&pm=c`;
    items.push({ u, t, a: text(pr['아티스트']), y: pr['발매연도']?.number ?? '', img: 'covers/' + name, c: color(t) });
  }
  for (const old of await fs.readdir('covers')) if (!keep.has(old)) await fs.unlink('covers/' + old);

  const cards = items.map(d => `<div class="lp" style="--c:${d.c}" data-u="${esc(d.u)}"><div class="box"><div class="disc"></div><img class="cov" src="${esc(d.img)}" alt="" loading="lazy"></div><div class="ledge"></div><div class="cap">${esc(d.t)}<i>${esc(d.a)}${d.y ? ' · ' + d.y : ''}</i></div></div>`).join('\n');

  const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LP Shelf</title>
<style>
html,body{margin:0;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Segoe UI",sans-serif}
.t{font-weight:700;font-size:15px;color:#37352f;margin:8px 16px 14px}
.row{display:flex;flex-wrap:wrap;gap:26px 34px;padding:0 16px 10px}
.lp{position:relative;width:120px;cursor:pointer}
.box{position:relative;width:120px;height:120px}
.disc{position:absolute;top:4px;left:4px;width:112px;height:112px;border-radius:50%;background:repeating-radial-gradient(circle,#111 0 2px,#1d1d1d 2px 4px);box-shadow:0 2px 6px rgba(0,0,0,.4);transition:transform .35s ease}
.disc:after{content:"";position:absolute;inset:38px;border-radius:50%;background:var(--c);box-shadow:inset 0 0 0 14px var(--c),inset 0 0 0 17px #111}
.cov{position:absolute;inset:0;width:120px;height:120px;border-radius:3px;box-shadow:0 4px 10px rgba(0,0,0,.28);transition:transform .25s ease;object-fit:cover}
.lp:hover .disc,.lp.on .disc{transform:translateX(34px) rotate(40deg)}
.lp:hover .cov,.lp.on .cov{transform:translateY(-4px)}
.ledge{height:8px;margin:0 -10px;background:#b08a63;border-radius:2px;box-shadow:0 5px 7px -4px rgba(0,0,0,.35)}
.cap{margin-top:7px;font-size:12px;font-weight:600;color:#37352f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cap i{display:block;font-style:normal;font-weight:400;font-size:11px;color:#888;overflow:hidden;text-overflow:ellipsis}
.empty{color:#999;font-size:13px;padding:0 16px}
</style></head><body>
<div class="t">💿 LP Shelf</div>
<div class="row">
${cards || '<div class="empty">소장 중인 LP가 아직 없어요.</div>'}
</div>
<script>
function go(u){let ok=true;try{window.top.location.href=u}catch(err){ok=false}setTimeout(()=>{window.open(u,'_blank')},ok?2500:0)}
document.querySelectorAll('.lp').forEach(e=>e.onclick=()=>{const u=e.dataset.u;
if(matchMedia('(hover:hover)').matches||e.classList.contains('on')){go(u);return}
document.querySelectorAll('.lp.on').forEach(x=>x.classList.remove('on'));e.classList.add('on')});
</script></body></html>
`;
  await fs.writeFile('index.html', html);
  await fs.writeFile('.nojekyll', '');
  console.log(`done: ${items.length} LPs on the shelf (${rows.length - items.length} skipped without cover)`);
}

main().catch(e => { console.error(e); process.exit(1); });
