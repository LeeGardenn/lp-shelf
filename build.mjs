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

// Gives every LP page without an icon the 💿 icon (needs "update content" permission on the Notion connection)
async function fillIcons() {
  let cursor, n = 0;
  try {
    do {
      const j = await notion('data_sources/' + DATA_SOURCE_ID + '/query', { page_size: 100, start_cursor: cursor }, '2025-09-03');
      for (const pg of j.results) {
        if (pg.icon) continue;
        const r = await fetch('https://api.notion.com/v1/pages/' + pg.id, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
          body: JSON.stringify({ icon: { type: 'emoji', emoji: '💿' } }),
        });
        if (!r.ok) { console.warn('icon not set (check the connection has update permission):', r.status); return; }
        n++;
      }
      cursor = j.has_more ? j.next_cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('icon fill skipped:', e.message); }
  if (n) console.log(`set 💿 icon on ${n} LP page(s)`);
}

// Closet: icon = colored circle matching the item's category (needs the connection on the 👕 옷장 table too)
const CLOSET_DS = '426b2fee-d8d2-810c-86f7-000bbb4e4dd3';
const CAT_DOT = { '상의': '🔵', '하의': '🟢', '아우터': '🟤', '원피스·세트': '🩷', '신발': '🟠', '가방': '🟣', '액세서리': '🟡' };
async function closetIcons() {
  let cursor, n = 0;
  try {
    do {
      const j = await notion('data_sources/' + CLOSET_DS + '/query', { page_size: 100, start_cursor: cursor }, '2025-09-03');
      for (const pg of j.results) {
        const want = CAT_DOT[pg.properties['카테고리']?.select?.name];
        if (!want || pg.icon?.emoji === want) continue;
        const r = await fetch('https://api.notion.com/v1/pages/' + pg.id, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
          body: JSON.stringify({ icon: { type: 'emoji', emoji: want } }),
        });
        if (!r.ok) { console.warn('closet icon not set:', r.status); return; }
        n++;
      }
      cursor = j.has_more ? j.next_cursor : undefined;
    } while (cursor);
  } catch (e) { console.warn('closet icons skipped:', e.message); }
  if (n) console.log(`updated ${n} closet icon(s)`);
}

async function queryAll() {
  const filter = { property: '상태', select: { equals: STATUS } };
  const sorts = [{ property: '구매일', direction: 'ascending' }, { timestamp: 'created_time', direction: 'ascending' }]; // oldest purchase first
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
  await fillIcons();
  await closetIcons();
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
.m{position:fixed;top:6px;bottom:6px;left:6px;display:flex;align-items:flex-start;z-index:9;opacity:0;pointer-events:none;transition:opacity .15s}
.m.show{opacity:1;pointer-events:auto}
.card{position:relative;background:#fff;color:#37352f;border-radius:10px;width:100%;max-height:100%;overflow:auto;display:flex;gap:16px;padding:16px;box-sizing:border-box;box-shadow:0 10px 32px rgba(0,0,0,.28),0 0 0 1px rgba(0,0,0,.05);transform:translateY(6px);transition:transform .15s}
.m.show .card{transform:none}
.card>img{width:120px;height:120px;flex:none;border-radius:4px;object-fit:cover;box-shadow:0 4px 12px rgba(0,0,0,.25)}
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
.open{display:inline-block;margin-top:12px;font-size:12px;color:#37352f;background:#f1f0ef;border:0;border-radius:5px;padding:5px 10px;cursor:pointer}
@media(max-width:460px){.card{flex-direction:column;align-items:center}.card>img{width:96px;height:96px}.info{width:100%}}
@media(hover:hover){.open{display:none}}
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
const HOVER=matchMedia('(hover:hover)').matches;
let cur=-1,timer;
function openPage(i){const u=D[i].u;const w=window.open(u,'_blank');if(!w)location.href=u}
function show(i,el){if(cur===i&&m.classList.contains('show'))return;cur=i;const d=D[i];
card.innerHTML='<img src="'+h(d.img)+'" alt=""><div class="info"><h2>'+h(d.t)+'</h2><div class="sub">'+h(d.a)+(d.y?' · '+d.y:'')+'</div>'
+'<div class="chips">'+d.g.map(x=>'<span class="chip">'+h(x)+'</span>').join('')+(d.r?'<span class="rate">'+h(d.r)+'</span>':'')+'</div>'
+(d.sides.length?'<div class="tl">'+d.sides.map(sd=>'<div class="side">'+(sd.s?'<b>'+h(sd.s)+'</b>':'')+'<ol>'+sd.t.map(x=>'<li>'+h(x)+'</li>').join('')+'</ol></div>').join('')+'</div>':'<div class="none">아직 수록곡이 없어요.</div>')
+(d.note?'<div class="note">'+h(d.note)+'</div>':'')
+'<button class="open">노션에서 열기 ↗</button></div>';
card.querySelector('.open').onclick=()=>openPage(i);
// place the card beside the hovered LP, on whichever side has more room
const r=el.getBoundingClientRect(),W=innerWidth,cw=Math.min(600,W-12);
let left=r.right+14; if(left+cw>W-6) left=r.left-14-cw; if(left<6) left=Math.max(6,Math.min(W-cw-6,r.left));
m.style.left=left+'px';m.style.width=cw+'px';card.scrollTop=0;m.classList.add('show')}
function hide(){cur=-1;m.classList.remove('show');document.querySelectorAll('.lp.on').forEach(x=>x.classList.remove('on'))}
const later=()=>{clearTimeout(timer);timer=setTimeout(hide,180)};
const keep=()=>clearTimeout(timer);
document.querySelectorAll('.lp').forEach(e=>{const i=+e.dataset.i;
if(HOVER){
  e.onmouseenter=()=>{keep();timer=setTimeout(()=>show(i,e),120)};
  e.onmouseleave=later;
  e.onclick=()=>openPage(i);
}else{
  e.onclick=()=>{if(e.classList.contains('on')){openPage(i);return}
    document.querySelectorAll('.lp.on').forEach(x=>x.classList.remove('on'));e.classList.add('on');show(i,e)};
}});
if(HOVER){m.onmouseenter=keep;m.onmouseleave=later}
else document.addEventListener('click',ev=>{if(!ev.target.closest('.lp')&&!ev.target.closest('.card'))hide()});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape')hide()});
</script></body></html>
`;
  await fs.writeFile('index.html', html);
  // Data for other widgets (e.g. the clock's daily song pick)
  await fs.writeFile('lp.json', JSON.stringify(items.map(({ u, t, a, img, sides }) => ({ u, t, a, img, songs: sides.flatMap(x => x.t) }))));
  await fs.writeFile('.nojekyll', '');
  console.log(`done: ${items.length} LPs on the shelf (${rows.length - items.length} skipped without cover)`);
}

main().catch(e => { console.error(e); process.exit(1); });
