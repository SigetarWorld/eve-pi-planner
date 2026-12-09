/* Valheim → «Сортировка»: ящики [AI] Валеры.
   Формат файла — как выгружает Валера (/valheim/data/valera_boxes.txt):
     # Имя [Биом · Вид], …        ← пояснение к ящику
     Табличка = Id, Id, …          ← правило ящика (имена игры)
     # ===== Не в ящиках: N =====  ← остальные вещи по биомам и видам: «# Вид: Имя (Id), …»
   Каталог вещей (имя, биом, вид) берём из того же файла. Состояние — localStorage. */
(function () {
    'use strict';

    const SRC = '/valheim/data/valera_boxes.txt?v=1';
    const ICON = (id) => `/style/icons/box/${encodeURIComponent(id)}.png`;
    const STATE_KEY = 'valera.boxes.v1';
    const COLL = new Intl.Collator('en', { sensitivity: 'base' });
    const BIOMES = ['Луга', 'Чёрный лес', 'Болото', 'Океан', 'Горы', 'Равнины', 'Туманные земли', 'Пепельные земли', 'Без биома'];

    const $ = (s, r = document) => r.querySelector(s);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /* ---------- каталог и разбор файла ---------- */
    const items = new Map();       // id → { id, n, b, c }
    let catOrder = [];             // порядок видов (как в файле)
    let boxes = [];                // [{ name, ids: [] }]

    function addCat(c) { if (c && !catOrder.includes(c)) catOrder.push(c); }

    function parse(text) {
        const lines = text.replace(/\r/g, '').split('\n');
        const cat = new Map();
        const order = [];
        const bx = [];
        let pending = null;            // пояснение над строкой ящика
        let biome = null;
        let inRest = false;
        const known = new Set();
        const seqs = [];               // порядок видов внутри каждого биома «Не в ящиках»
        let seq = null;
        lines.forEach((raw) => {
            const l = raw.trim();
            if (!l) return;
            if (/^#\s*=+\s*Не в ящиках/i.test(l)) { inRest = true; pending = null; return; }
            if (l.startsWith('#')) {
                const body = l.replace(/^#\s?/, '');
                if (inRest) {
                    const bm = body.match(/^---\s*(.+?)\s*\(\d+\)\s*---$/);
                    if (bm) { biome = bm[1]; seq = []; seqs.push(seq); return; }
                    if (!body || !body.includes('(')) return;
                    // «Вид: Имя (Id), …» — вид может сам содержать «:» («Медовуха: здоровье»)
                    let c = null; let rest = null;
                    let idx = body.indexOf(': ');
                    while (idx > 0) {
                        const pre = body.slice(0, idx); const post = body.slice(idx + 2);
                        const beforeParen = post.slice(0, post.indexOf('(') < 0 ? post.length : post.indexOf('('));
                        if (known.has(pre) || !beforeParen.includes(':')) { c = pre; rest = post; break; }
                        idx = body.indexOf(': ', idx + 2);
                    }
                    if (!c) return;
                    if (seq) seq.push(c);
                    const re = /\s*(.+?) \(([A-Za-z0-9_]+)\)\s*(?:,|$)/g;
                    let m;
                    while ((m = re.exec(rest))) cat.set(m[2], { id: m[2], n: m[1].trim(), b: biome || 'Без биома', c });
                    return;
                }
                // пояснение к ящику: «Имя [Биом · Вид], …»
                const found = [];
                const re = /\s*([^\[\]]+?) \[([^\]·]+?) · ([^\]]+?)\]\s*(?:,|$)/g;
                let m;
                while ((m = re.exec(body))) found.push({ n: m[1].trim(), b: m[2].trim(), c: m[3].trim() });
                pending = found.length ? found : null;
                return;
            }
            const eq = l.indexOf('=');
            if (eq < 0 || inRest) return;
            const name = l.slice(0, eq).trim();
            const ids = l.slice(eq + 1).split(',').map((x) => x.trim()).filter(Boolean);
            ids.forEach((id, k) => {
                const info = pending && pending[k];
                if (info) {
                    cat.set(id, { id, n: info.n, b: info.b, c: info.c });
                    known.add(info.c);
                }
            });
            bx.push({ name, ids });
            pending = null;
        });
        /* общий порядок видов Валеры: склеиваем порядки по биомам (топологически) */
        const first = new Map();
        seqs.flat().forEach((c, i) => { if (!first.has(c)) first.set(c, i); });
        const after = new Map([...first.keys()].map((c) => [c, new Set()]));
        seqs.forEach((q) => q.forEach((c, i) => { if (i) after.get(q[i - 1]).add(c); }));
        const indeg = new Map([...first.keys()].map((c) => [c, 0]));
        after.forEach((set) => set.forEach((c) => indeg.set(c, indeg.get(c) + 1)));
        const ready = [...first.keys()].filter((c) => !indeg.get(c));
        while (ready.length) {
            ready.sort((a, b) => first.get(a) - first.get(b));
            const c = ready.shift();
            order.push(c);
            after.get(c).forEach((d) => { indeg.set(d, indeg.get(d) - 1); if (!indeg.get(d)) ready.push(d); });
        }
        first.forEach((_, c) => { if (!order.includes(c)) order.push(c); });
        known.forEach((c) => { if (!order.includes(c)) order.push(c); });
        return { cat, order, boxes: bx };
    }

    /* ---------- выгрузка в том же виде ---------- */
    function pad(n) { return String(n).padStart(2, '0'); }
    function exportText() {
        const d = new Date();
        const out = [
            `# Сортировка по ящикам Валеры — ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
            '# Строка: Табличка ящика = вещи (имена игры через запятую). Строки с # — пояснения, их можно не трогать.',
            '# Загрузить: окно Валеры → «Ящики» → «загрузить». Все правила ящиков заменятся этим файлом.',
            '',
            '# В квадратных скобках у вещи — биом и вид. В конце — вещи, которых нет ни в одном ящике (по биомам и видам):',
            '# чтобы Валера их раскладывал, допиши имя игры (в круглых скобках после названия) в строку нужного ящика.',
            '',
        ];
        boxes.forEach((bx) => {
            out.push('# ' + bx.ids.map((id) => { const it = items.get(id); return it ? `${it.n} [${it.b} · ${it.c}]` : id; }).join(', '));
            out.push(`${bx.name} = ${bx.ids.join(', ')}`);
            out.push('');
        });
        const rest = restItems();
        out.push(`# ================= Не в ящиках: ${rest.length} =================`);
        out.push('#');
        const byB = groupRest(rest);
        const blocks = [];
        BIOMES.concat([...byB.keys()].filter((b) => !BIOMES.includes(b))).forEach((b) => {
            const cats = byB.get(b);
            if (!cats) return;
            const n = [...cats.values()].reduce((a, l) => a + l.length, 0);
            const lines = [`# --- ${b} (${n}) ---`];
            catSorted(cats).forEach(([c, list]) => lines.push(`# ${c}: ${list.map((it) => `${it.n} (${it.id})`).join(', ')}`));
            blocks.push(lines.join('\n'));
        });
        out.push(blocks.join('\n#\n'));
        return out.join('\n') + '\n';
    }

    /* ---------- вещи вне ящиков: биом → вид → вещи (по алфавиту) ---------- */
    const inBoxes = () => new Set(boxes.flatMap((b) => b.ids));
    function restItems() {
        const used = inBoxes();
        return [...items.values()].filter((it) => !used.has(it.id));
    }
    function groupRest(list) {
        const byB = new Map();
        list.forEach((it) => {
            if (!byB.has(it.b)) byB.set(it.b, new Map());
            const m = byB.get(it.b);
            if (!m.has(it.c)) m.set(it.c, []);
            m.get(it.c).push(it);
        });
        // как у Валеры: латиница раньше кириллицы, без учёта регистра и дефисов
        byB.forEach((m) => m.forEach((l) => l.sort((a, b) => COLL.compare(a.n.replace(/-/g, ''), b.n.replace(/-/g, '')))));
        return byB;
    }
    const catSorted = (cats) => [...cats.entries()].sort((a, b) => {
        const x = catOrder.indexOf(a[0]); const y = catOrder.indexOf(b[0]);
        return (x < 0 ? 999 : x) - (y < 0 ? 999 : y) || a[0].localeCompare(b[0], 'ru');
    });

    /* ---------- состояние ---------- */
    function save() { try { localStorage.setItem(STATE_KEY, JSON.stringify({ boxes, open: [...openBiomes] })); } catch (e) { /* */ } }
    function loadState() { try { return JSON.parse(localStorage.getItem(STATE_KEY)); } catch (e) { return null; } }
    function applyParsed(p, replaceBoxes) {
        p.cat.forEach((v, k) => items.set(k, v));
        if (p.order.length) { const old = catOrder; catOrder = p.order.slice(); old.forEach(addCat); }
        if (replaceBoxes) boxes = p.boxes.map((b) => ({ name: b.name, ids: [...new Set(b.ids)] }));
        // вещи из ящиков, которых нет в каталоге, — тоже в каталог (без описания)
        boxes.forEach((b) => b.ids.forEach((id) => { if (!items.has(id)) items.set(id, { id, n: id, b: 'Без биома', c: 'Прочее' }); }));
    }

    /* ---------- отрисовка ---------- */
    const boxesEl = $('#vs-boxes');
    const restEl = $('#vs-rest');
    const restCount = $('#vs-rest-count');
    const findEl = $('#vs-find');
    const biomeSel = $('#vs-biome');
    let openBiomes = new Set();
    let selected = new Set();       // выделенные вещи (для перетаскивания пачкой)

    const tipOf = (it) => `${it.n}\n${it.b} · ${it.c}\n${it.id}`;
    const chip = (id, from) => {
        const it = items.get(id) || { id, n: id, b: '?', c: '?' };
        return `<span class="vs-item${selected.has(id) ? ' is-sel' : ''}" draggable="true" data-id="${esc(id)}" data-from="${esc(from)}" data-tip="${esc(tipOf(it))}">
            <img src="${ICON(id)}" alt="" loading="lazy" data-short="${esc(it.n.slice(0, 2))}"></span>`;
    };

    function renderBoxes() {
        // «Новый ящик» — первым, чтобы до него было близко тащить
        boxesEl.innerHTML = `<section class="vs-box vs-box-new" data-drop="new">
            <form class="vs-new" id="vs-new-form"><input class="vs-box-name" id="vs-new-name" placeholder="Новый ящик — табличка" maxlength="40" spellcheck="false">
            <button type="submit" class="btn btn--sm">Создать</button></form>
            <p class="vs-hint">или перетащите сюда вещи — ящик создастся сам</p>
        </section>` + boxes.map((b, i) => `<section class="vs-box${b.fold ? ' is-fold' : ''}" data-box="${i}" data-drop="${i}">
            <header class="vs-box-head">
                <span class="vs-drag" draggable="true" data-boxdrag="${i}" data-tip="Перетащить ящик">⋮⋮</span>
                <input class="vs-box-name" value="${esc(b.name)}" data-rename="${i}" aria-label="Табличка ящика" spellcheck="false">
                <span class="vs-box-count">${b.ids.length}</span>
                <button type="button" class="vs-x vs-fold" data-fold="${i}" aria-expanded="${!b.fold}" data-tip="${b.fold ? 'Развернуть ящик' : 'Свернуть ящик'}">${b.fold ? '▸' : '▾'}</button>
                <button type="button" class="vs-x" data-delbox="${i}" aria-label="Удалить ящик" data-tip="Удалить ящик\nвещи вернутся в «Не в ящиках»">×</button>
            </header>
            <div class="vs-drop">${b.ids.map((id) => chip(id, i)).join('') || '<span class="vs-empty">Перетащите сюда вещи</span>'}</div>
        </section>`).join('');
    }

    function renderRest() {
        const q = findEl.value.trim().toLowerCase();
        const bf = biomeSel.value;
        const all = restItems();
        restCount.textContent = all.length;
        const list = all.filter((it) => (!bf || it.b === bf) && (!q || it.n.toLowerCase().includes(q) || it.id.toLowerCase().includes(q) || it.c.toLowerCase().includes(q)));
        const byB = groupRest(list);
        restEl.innerHTML = BIOMES.concat([...byB.keys()].filter((b) => !BIOMES.includes(b))).filter((b) => byB.has(b)).map((b) => {
            const cats = byB.get(b);
            const n = [...cats.values()].reduce((a, l) => a + l.length, 0);
            const open = q || bf || openBiomes.has(b);
            return `<details class="vs-biome"${open ? ' open' : ''} data-biome="${esc(b)}">
                <summary><span class="vs-group" draggable="true" data-group="${esc(b)}" data-tip="Перетащите — весь биом в ящик">${esc(b)}</span> <span class="vs-n">${n}</span></summary>
                ${catSorted(cats).map(([c, l]) => `<div class="vs-cat">
                    <div class="vs-cat-head"><span class="vs-group" draggable="true" data-group="${esc(b)}" data-cat="${esc(c)}" data-tip="Перетащите — весь вид в ящик">${esc(c)}</span> <span class="vs-n">${l.length}</span></div>
                    <div class="vs-cat-items">${l.map((it) => chip(it.id, 'rest')).join('')}</div>
                </div>`).join('')}
            </details>`;
        }).join('') || '<p class="vs-empty">Ничего не найдено</p>';
    }
    function render() { renderBoxes(); renderRest(); }

    /* ---------- перенос вещей ---------- */
    function moveIds(ids, to) {
        ids = [...new Set(ids)];
        boxes.forEach((b) => { b.ids = b.ids.filter((id) => !ids.includes(id)); });
        if (to === 'rest') { /* просто убрали из ящиков */ }
        else if (to === 'new') {
            const it = items.get(ids[0]);
            boxes.push({ name: (it ? it.c : 'Ящик').replace(/[=,#]/g, ' ').slice(0, 40), ids });
        } else boxes[Number(to)].ids.push(...ids);
        selected = new Set();
        save(); render();
    }
    function groupIds(b, c) {
        const q = findEl.value.trim().toLowerCase();
        return restItems().filter((it) => it.b === b && (!c || it.c === c)
            && (!q || it.n.toLowerCase().includes(q) || it.id.toLowerCase().includes(q) || it.c.toLowerCase().includes(q))).map((it) => it.id);
    }

    let drag = null;   // { ids } | { box }
    document.addEventListener('dragstart', (e) => {
        const bd = e.target.closest('[data-boxdrag]');
        if (bd) { drag = { box: Number(bd.dataset.boxdrag) }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'box'); return; }
        const g = e.target.closest('[data-group]');
        if (g) { drag = { ids: groupIds(g.dataset.group, g.dataset.cat) }; e.dataTransfer.setData('text/plain', drag.ids.join(',')); return; }
        const it = e.target.closest('.vs-item');
        if (!it) return;
        const id = it.dataset.id;
        drag = { ids: selected.has(id) ? [...selected] : [id] };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', drag.ids.join(','));
        document.body.classList.add('vs-dragging');
    });
    document.addEventListener('dragend', () => { drag = null; document.body.classList.remove('vs-dragging'); document.querySelectorAll('.is-over').forEach((x) => x.classList.remove('is-over')); });
    const dropTarget = (el) => el && (el.closest('[data-drop]') || el.closest('#vs-rest-panel'));
    document.addEventListener('dragover', (e) => {
        if (!drag) return;
        const t = drag.box != null ? e.target.closest('.vs-box[data-box]') : dropTarget(e.target);
        if (!t) return;
        e.preventDefault();
        document.querySelectorAll('.is-over').forEach((x) => { if (x !== t) x.classList.remove('is-over'); });
        t.classList.add('is-over');
    });
    document.addEventListener('drop', (e) => {
        if (!drag) return;
        if (drag.box != null) {                   // порядок ящиков
            const t = e.target.closest('.vs-box[data-box]');
            if (!t) return;
            e.preventDefault();
            const to = Number(t.dataset.box);
            const [b] = boxes.splice(drag.box, 1);
            boxes.splice(to, 0, b);
            save(); render();
            return;
        }
        const t = dropTarget(e.target);
        if (!t) return;
        e.preventDefault();
        const to = t.id === 'vs-rest-panel' ? 'rest' : t.dataset.drop;
        if (drag.ids.length) moveIds(drag.ids, to);
    });

    /* клик — выделить (Ctrl/Shift — несколько), двойной клик — вернуть из ящика */
    document.addEventListener('click', (e) => {
        const it = e.target.closest('.vs-item');
        if (!it) return;
        const id = it.dataset.id;
        if (!(e.ctrlKey || e.metaKey || e.shiftKey)) selected = new Set(selected.has(id) && selected.size === 1 ? [] : [id]);
        else if (selected.has(id)) selected.delete(id); else selected.add(id);
        document.querySelectorAll('.vs-item').forEach((x) => x.classList.toggle('is-sel', selected.has(x.dataset.id)));
        $('#vs-sel').textContent = selected.size ? `Выбрано: ${selected.size} — перетащите в ящик` : '';
    });
    document.addEventListener('dblclick', (e) => {
        const it = e.target.closest('.vs-item[data-from]:not([data-from="rest"])');
        if (it) moveIds([it.dataset.id], 'rest');
    });

    /* подтверждение в стиле сайта */
    function confirmBox(title, text, okText) {
        return new Promise((resolve) => {
            const m = document.createElement('div');
            m.className = 'vs-modal';
            m.innerHTML = `<div class="vs-modal-box" role="dialog" aria-modal="true" aria-labelledby="vs-m-t">
                <h3 id="vs-m-t">${esc(title)}</h3><p>${esc(text)}</p>
                <div class="vs-modal-act"><button type="button" class="btn btn--sm" data-ok>${esc(okText)}</button>
                <button type="button" class="btn btn--sm btn--teal" data-no>Отмена</button></div></div>`;
            document.body.appendChild(m);
            const done = (v) => { m.remove(); document.removeEventListener('keydown', key); resolve(v); };
            const key = (e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
            document.addEventListener('keydown', key);
            m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-no]')) done(false); else if (e.target.closest('[data-ok]')) done(true); });
            m.querySelector('[data-no]').focus();
        });
    }
    boxesEl.addEventListener('click', async (e) => {
        const f = e.target.closest('[data-fold]');
        if (f) { const b = boxes[Number(f.dataset.fold)]; b.fold = !b.fold; save(); renderBoxes(); return; }
        const d = e.target.closest('[data-delbox]');
        if (!d) return;
        const b = boxes[Number(d.dataset.delbox)];
        const ok = await confirmBox('Удалить ящик?', `«${b.name}»${b.ids.length ? ` — ${b.ids.length} вещ. вернутся в «Не в ящиках»` : ' — пустой'}.`, 'Удалить');
        if (!ok) return;
        boxes.splice(boxes.indexOf(b), 1);
        save(); render();
    });
    boxesEl.addEventListener('change', (e) => {
        const r = e.target.closest('[data-rename]');
        if (!r) return;
        const v = r.value.replace(/[=,#]/g, ' ').trim();
        if (v) { boxes[Number(r.dataset.rename)].name = v; save(); }
        r.value = boxes[Number(r.dataset.rename)].name;
    });
    boxesEl.addEventListener('submit', (e) => {
        if (e.target.id !== 'vs-new-form') return;
        e.preventDefault();
        const v = $('#vs-new-name').value.replace(/[=,#]/g, ' ').trim();
        if (!v) return;
        boxes.push({ name: v, ids: selected.size ? [...selected] : [] });
        if (selected.size) boxes.forEach((b, i) => { if (i < boxes.length - 1) b.ids = b.ids.filter((id) => !selected.has(id)); });
        selected = new Set();
        save(); render();
    });
    restEl.addEventListener('toggle', (e) => {
        const d = e.target;
        if (!d.dataset || !d.dataset.biome || findEl.value.trim() || biomeSel.value) return;
        if (d.open) openBiomes.add(d.dataset.biome); else openBiomes.delete(d.dataset.biome);
        save();
    }, true);
    findEl.addEventListener('input', renderRest);
    // нет картинки — первые буквы названия
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (img.tagName !== 'IMG' || !img.closest('.vs-item')) return;
        const b = document.createElement('b');
        b.textContent = img.dataset.short || '?';
        img.replaceWith(b);
    }, true);
    biomeSel.addEventListener('change', renderRest);

    /* ---------- файлы ---------- */
    $('#vs-export').addEventListener('click', () => {
        const blob = new Blob([exportText()], { type: 'text/plain;charset=utf-8' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'Valera_ящики.txt' });
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $('#vs-import').addEventListener('change', async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const p = parse(await f.text());
        if (!p.boxes.length && !p.cat.size) { window.alert('В файле не нашлось ни ящиков, ни вещей.'); return; }
        applyParsed(p, true);
        save(); render();
        e.target.value = '';
    });
    $('#vs-reset').addEventListener('click', async () => {
        if (!(await confirmBox('Сбросить ящики?', 'Ящики вернутся к исходному файлу, все ваши изменения пропадут.', 'Сбросить'))) return;
        applyParsed(parse(await fetch(SRC).then((r) => r.text())), true);
        save(); render();
    });

    /* ---------- подсказка (первая строка — заголовок) ---------- */
    const tip = document.createElement('div');
    tip.className = 'vs-tip';
    tip.hidden = true;
    document.body.appendChild(tip);
    document.addEventListener('mouseover', (e) => {
        const t = e.target.closest('[data-tip]');
        if (!t) { tip.hidden = true; return; }
        const [head, ...rest] = t.dataset.tip.split('\n');
        tip.innerHTML = `<b>${esc(head)}</b>${esc(rest.join('\n'))}`;
        tip.hidden = false;
    });
    document.addEventListener('mousemove', (e) => {
        if (tip.hidden) return;
        const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
        const y = e.clientY + 18 + tip.offsetHeight > window.innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
        tip.style.left = x + 'px'; tip.style.top = y + 'px';
    });
    document.addEventListener('dragstart', () => { tip.hidden = true; }, true);

    /* ---------- старт ---------- */
    biomeSel.innerHTML = '<option value="">все биомы</option>' + BIOMES.map((b) => `<option>${esc(b)}</option>`).join('');
    fetch(SRC).then((r) => r.text()).then((t) => {
        const st = loadState();
        applyParsed(parse(t), !st);
        if (st && Array.isArray(st.boxes)) { boxes = st.boxes; applyParsed({ cat: new Map(), order: [], boxes: [] }, false); }
        if (st && Array.isArray(st.open)) openBiomes = new Set(st.open);
        render();
    }).catch(() => { restEl.innerHTML = '<p class="vs-empty">Не удалось загрузить данные.</p>'; });
}());
