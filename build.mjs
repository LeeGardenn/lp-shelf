// LP Shelf builder: reads the Notion "💿 LP" table and writes index.html + covers/.
// Runs inside GitHub Actions. Needs the NOTION_TOKEN secret. No packages needed (Node 20+).
import fs from 'node:fs/promises';

const DATA_SOURCE_ID = '426b2fee-d8d2-819c-ba0f-000b4094f558'; // 💿 LP
const DATABASE_ID = '426b2feed8d2811db0d7c6258fb3e127';
const STATUS = '💿 소장 중';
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

async function notionGet(path) {
  const r = await fetch('https://api.notion.com/v1/' + path, {
    headers: { Authorization: `Bearer ${TOKEN}`, 'Notion-Version': '2022-06-28' },
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${r.status} ${j.code}: ${j.message}`);
  return j;
}

// Reads the LP page body: "### Side A" headings + numbered lists, and an ℹ️ callout as a note
async function readTracks(pageId) {
  const sides = [];
  let note = '';
  try {
    let cursor;
    do {
      const j = await notionGet(`blocks/${pageId}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
      for (const b of j.results) {
        const rt = (b[b.type]?.rich_text || []).map(t => t.plain_text).join('').trim();
        if (b.type === 'heading_3') sides.push({ s: rt, t: [] });
        else if (b.type === 'numbered_list_item' || b.type === 'bulleted_list_item') {
          if (!sides.length) sides.push({ s: '', t: [] });
          sides[sides.length - 1].t.push(rt);
        } else if (b.type === 'callout' && !note) note = rt;
        else if (b.type === 'paragraph' && rt.startsWith('ℹ️') && !note) note = rt.replace(/^ℹ️\s*/, '');
      }
      cursor = j.has_more ? j.next_cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('tracklist read failed:', pageId, e.message); }
  return { sides: sides.filter(x => x.t.length), note };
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
    const { sides, note } = await readTracks(pg.id);
    items.push({
      u: pg.url, t, a: text(pr['아티스트']), y: pr['발매연도']?.number ?? '', img: 'covers/' + name, c: color(t),
      g: (pr['장르']?.multi_select || []).map(o => o.name), r: pr['별점']?.select?.name || '', sides, note,
    });
  }
  for (const old of await fs.readdir('covers')) if (!keep.has(old)) await fs.unlink('covers/' + old);

  const cards = items.map((d, i) => `<div class="lp" style="--c:${d.c}" data-i="${i}"><div class="box"><div class="disc"></div><img class="cov" src="${esc(d.img)}" alt="" loading="lazy"></div><div class="ledge"></div><div class="cap">${esc(d.t)}<i>${esc(d.a)}${d.y ? ' · ' + d.y : ''}</i></div></div>`).join('\n');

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
.m{position:fixed;inset:0;background:rgba(15,15,15,.45);display:flex;align-items:center;justify-content:center;padding:10px;z-index:9;opacity:0;pointer-events:none;transition:opacity .2s}
.m.show{opacity:1;pointer-events:auto}
.card{position:relative;background:#fff;color:#37352f;border-radius:10px;width:100%;max-width:640px;max-height:100%;overflow:auto;display:flex;gap:18px;padding:18px;box-sizing:border-box;box-shadow:0 12px 40px rgba(0,0,0,.3);transform:translateY(8px);transition:transform .2s}
.m.show .card{transform:none}
.card>img{width:150px;height:150px;flex:none;border-radius:4px;object-fit:cover;box-shadow:0 4px 12px rgba(0,0,0,.25)}
.info{flex:1;min-width:0}
.info h2{margin:0 26px 4px 0;font-size:18px;line-height:1.3}
.sub{font-size:13px;color:#787774}
.chips{margin:8px 0 2px;display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.chip{font-size:11px;background:#f1f0ef;border-radius:4px;padding:2px 7px}
.rate{font-size:12px}
.tl{margin-top:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px 16px}
.side b{display:block;font-size:11px;letter-spacing:.04em;color:#9b9a97;text-transform:uppercase;margin-bottom:3px}
.side ol{margin:0;padding-left:20px;font-size:12.5px;line-height:1.55}
.note{margin-top:10px;font-size:11.5px;color:#9b9a97}
.none{margin-top:12px;font-size:12px;color:#9b9a97}
.x{position:absolute;top:10px;right:12px;border:0;background:none;font-size:20px;line-height:1;color:#9b9a97;cursor:pointer}
.open{display:inline-block;margin-top:12px;font-size:12px;color:#37352f;background:#f1f0ef;border:0;border-radius:5px;padding:5px 10px;cursor:pointer}
@media(max-width:460px){.card{flex-direction:column;align-items:center}.card>img{width:120px;height:120px}.info{width:100%}}
</style></head><body>
<div class="t">💿 LP Shelf</div>
<div class="row">
${cards || '<div class="empty">소장 중인 LP가 아직 없어요.</div>'}
</div>
<div class="m" id="m"><div class="card" id="card"></div></div>
<script>
const D=${JSON.stringify(items.map(({u,t,a,y,img,g,r,sides,note})=>({u,t,a,y,img,g,r,sides,note}))).replace(/</g,'\\u003c')};
const m=document.getElementById('m'),card=document.getElementById('card');
const h=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function show(i){const d=D[i];
card.innerHTML='<button class="x" aria-label="닫기">×</button><img src="'+h(d.img)+'" alt=""><div class="info"><h2>'+h(d.t)+'</h2><div class="sub">'+h(d.a)+(d.y?' · '+d.y:'')+'</div>'
+'<div class="chips">'+d.g.map(x=>'<span class="chip">'+h(x)+'</span>').join('')+(d.r?'<span class="rate">'+h(d.r)+'</span>':'')+'</div>'
+(d.sides.length?'<div class="tl">'+d.sides.map(sd=>'<div class="side">'+(sd.s?'<b>'+h(sd.s)+'</b>':'')+'<ol>'+sd.t.map(x=>'<li>'+h(x)+'</li>').join('')+'</ol></div>').join('')+'</div>':'<div class="none">아직 수록곡이 없어요.</div>')
+(d.note?'<div class="note">'+h(d.note)+'</div>':'')
+'<button class="open">노션에서 열기 ↗</button></div>';
card.querySelector('.x').onclick=hide;
card.querySelector('.open').onclick=()=>{const w=window.open(d.u,'_blank');if(!w)location.href=d.u};
card.scrollTop=0;m.classList.add('show')}
function hide(){m.classList.remove('show');document.querySelectorAll('.lp.on').forEach(x=>x.classList.remove('on'))}
m.onclick=e=>{if(e.target===m)hide()};
document.addEventListener('keydown',e=>{if(e.key==='Escape')hide()});
document.querySelectorAll('.lp').forEach(e=>e.onclick=()=>{
if(matchMedia('(hover:hover)').matches||e.classList.contains('on')){show(+e.dataset.i);return}
document.querySelectorAll('.lp.on').forEach(x=>x.classList.remove('on'));e.classList.add('on')});
</script></body></html>
`;
  await fs.writeFile('index.html', html);
  await fs.writeFile('.nojekyll', '');
  console.log(`done: ${items.length} LPs on the shelf (${rows.length - items.length} skipped without cover)`);
}

main().catch(e => { console.error(e); process.exit(1); });
