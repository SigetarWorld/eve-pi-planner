/* Вкладка «Фиты»: сохранённые фиты (текст EFT из игры).
   Хранятся в браузере (localStorage evepi.fits), можно выгрузить и загрузить файлом.
   По каждому фиту — итог для выбранного персонажа («доступен» / что мешает),
   кнопки «Проверить» (окно «Фит» из js/fit.js), «Копировать» (обратно в игру), «Удалить». */
(function () {
    'use strict';

    const root = document.getElementById('fits');
    if (!root) return;

    const ESI = 'https://esi.evetech.net/latest';
    const KEY = 'evepi.fits';
    const IDS_KEY = 'evepi.fitIds';
    const CHAR_KEY = 'evepi.fitsChar';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };

    const listEl = root.querySelector('#fits-list');
    const ta = root.querySelector('#fits-text');
    const charSel = root.querySelector('#fits-char');
    const msg = root.querySelector('#fits-msg');
    let fits = load(KEY, []);
    const ids = load(IDS_KEY, {});            // имя → typeId (иконки)
    const verdicts = new Map();               // `${fitId}|${charId}` → итог

    /* ---------- разбор EFT: шапка, группы слотов (по пустым строкам), дроны и груз (xN) ---------- */
    const SECTIONS = ['Лоу-слоты', 'Мид-слоты', 'Хай-слоты', 'Риги', 'Подсистемы'];
    function parse(text) {
        const lines = String(text).replace(/\r/g, '').split('\n').map((l) => l.trim());
        const head = (lines.find(Boolean) || '').match(/^\[([^,\]]+),?\s*([^\]]*)\]$/);
        const groups = []; let cur = null; const cargo = [];
        lines.slice(lines.findIndex(Boolean) + 1).forEach((l) => {
            if (!l) { cur = null; return; }
            if (/^\[empty .* slot\]$/i.test(l)) { if (!cur) { cur = []; groups.push(cur); } return; }
            const q = l.match(/^(.*?)\s+x(\d+)$/i);
            if (q) { cargo.push({ name: q[1].split(',')[0].trim(), qty: Number(q[2]) }); return; }
            if (!cur) { cur = []; groups.push(cur); }
            const [mod, charge] = l.replace(/\s*\/offline$/i, '').split(',').map((x) => x.trim());
            cur.push({ name: mod, charge: charge || '' });
        });
        return { ship: head ? head[1].trim() : '', title: head ? head[2].trim() : '', groups, cargo };
    }
    const sig = (t) => String(t).replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

    async function resolveIds(names) {
        const need = [...new Set(names)].filter((n) => n && !(n in ids));
        for (let i = 0; i < need.length; i += 400) {
            const part = need.slice(i, i + 400);
            try {
                const r = await fetch(`${ESI}/universe/ids/?datasource=tranquility&language=en`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) });
                const j = r.ok ? await r.json() : {};
                const got = new Map((j.inventory_types || []).map((t) => [t.name.toLowerCase(), t.id]));
                part.forEach((n) => { ids[n] = got.get(n.toLowerCase()) || 0; });
            } catch (e) { /* без иконок */ }
        }
        store(IDS_KEY, ids);
    }
    const icon = (name, size = 32) => (ids[name] ? `<img src="https://images.evetech.net/types/${ids[name]}/icon?size=${size}" alt="" loading="lazy">` : '<span class="fits-noicon"></span>');

    /* ---------- отрисовка ---------- */
    function fillChars() {
        const list = typeof eveChars === 'function' ? eveChars() : [];
        const cur = String(load(CHAR_KEY, ''));
        charSel.innerHTML = list.length ? list.map((c) => `<option value="${Number(c.characterId)}"${String(c.characterId) === cur ? ' selected' : ''}>${esc(c.characterName)}</option>`).join('')
            : '<option value="">нет персонажей</option>';
    }
    function verdictHtml(f) {
        const v = verdicts.get(`${f.id}|${charSel.value}`);
        if (!charSel.value) return '';
        if (!v) return '<span class="fits-v is-wait">проверяю…</span>';
        if (v.noAccess) return '<span class="fits-v is-no">нет доступа к навыкам</span>';
        if (v.ok) return '<span class="fits-v is-ok">✓ доступен</span>';
        const why = [v.must ? `навыков: ${v.must}` : '', v.cpuShort ? `CPU −${v.cpuShort.toFixed(2)} тф` : '', v.pgShort ? `энергосеть −${Math.round(v.pgShort)} МВт` : ''].filter(Boolean).join(' · ');
        return `<span class="fits-v is-no" title="${esc(why)}">✗ недоступен</span><small class="fits-why">${esc(why)}</small>`;
    }
    function render() {
        if (!fits.length) { listEl.innerHTML = '<p class="bd-dim fits-empty">Фитов пока нет — вставьте фит слева и нажмите «Сохранить».</p>'; return; }
        const byShip = new Map();
        fits.forEach((f) => { const p = parse(f.text); if (!byShip.has(p.ship)) byShip.set(p.ship, []); byShip.get(p.ship).push({ f, p }); });
        listEl.innerHTML = [...byShip.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([ship, list]) => `<section class="fits-ship">
            <h3 class="fits-ship-head">${ids[ship] ? `<img src="https://images.evetech.net/types/${ids[ship]}/render?size=64" alt="" width="40" height="40">` : ''}${esc(ship || 'Корабль?')} <span class="bd-dim">${list.length}</span></h3>
            <div class="fits-grid">${list.map(({ f, p }) => `<article class="fits-card${f.open ? ' is-open' : ''}" data-fit="${esc(f.id)}">
                <header class="fits-card-head">
                    <button type="button" class="fits-name" data-act="toggle" aria-expanded="${!!f.open}">${esc(p.title || 'без названия')}</button>
                    <span class="fits-verdict">${verdictHtml(f)}</span>
                </header>
                <div class="fits-slots">${p.groups.map((g, i) => g.length ? `<span>${p.groups.length === 1 ? 'Модули' : SECTIONS[i] || 'Слоты'}: <b>${g.length}</b></span>` : '').join('')}${p.cargo.length ? `<span>Дроны и груз: <b>${p.cargo.length}</b></span>` : ''}</div>
                ${f.open ? `<div class="fits-mods">${p.groups.map((g, i) => !g.length ? '' : `<div class="fits-sec"><div class="fits-sec-h">${p.groups.length === 1 ? 'Модули' : SECTIONS[i] || 'Слоты'}</div>
                    ${g.map((m) => `<div class="fits-mod">${icon(m.name)}<span>${esc(m.name)}${m.charge ? `<small>${esc(m.charge)}</small>` : ''}</span></div>`).join('')}</div>`).join('')}
                    ${p.cargo.length ? `<div class="fits-sec"><div class="fits-sec-h">Дроны и груз</div>${p.cargo.map((m) => `<div class="fits-mod">${icon(m.name)}<span>${esc(m.name)}</span><b>×${m.qty}</b></div>`).join('')}</div>` : ''}
                </div>` : ''}
                <footer class="fits-act">
                    <button type="button" class="bd-link" data-act="check" title="Навыки и фитинг для выбранного персонажа">Проверить</button>
                    <button type="button" class="bd-link" data-act="rename">Переименовать</button>
                    <button type="button" class="bd-link" data-act="copy">Копировать</button>
                    <button type="button" class="bd-link fits-del" data-act="del">Удалить</button>
                </footer>
            </article>`).join('')}</div>
        </section>`).join('');
    }

    /* итоги для выбранного персонажа — по одному фиту за раз */
    let vSeq = 0;
    async function checkAll() {
        const my = ++vSeq;
        const cid = charSel.value;
        if (!cid || !window.evepiFit) return;
        for (const f of fits) {
            const k = `${f.id}|${cid}`;
            if (verdicts.has(k)) continue;
            // eslint-disable-next-line no-await-in-loop
            const v = await window.evepiFit.verdict(f.text, cid).catch(() => null);
            if (my !== vSeq) return;
            verdicts.set(k, v || { noAccess: true });
            const el = listEl.querySelector(`[data-fit="${CSS.escape(f.id)}"] .fits-verdict`);
            if (el) el.innerHTML = verdictHtml(f);
        }
    }
    async function refresh() {
        await resolveIds(fits.flatMap((f) => { const p = parse(f.text); return [p.ship, ...p.groups.flat().map((m) => m.name), ...p.cargo.map((m) => m.name)]; }));
        render();
        checkAll();
    }

    /* ---------- действия ---------- */
    const say = (t) => { msg.textContent = t; clearTimeout(say.t); say.t = setTimeout(() => { msg.textContent = ''; }, 5000); };
    function addFits(texts) {
        let added = 0;
        texts.forEach((t) => {
            const s = sig(t);
            if (!s || !/^\[[^\]]+\]/.test(s)) return;
            if (fits.some((f) => sig(f.text) === s)) return;
            fits.push({ id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: String(t).replace(/\r/g, '').trim(), added: Date.now() });
            added++;
        });
        store(KEY, fits);
        return added;
    }
    // несколько фитов подряд в одном тексте — каждый с новой строки «[Корабль, Название]»
    const splitFits = (text) => String(text).replace(/\r/g, '').split(/\n(?=\s*\[[^\]\n]+,[^\]\n]*\]\s*$)/m);
    root.querySelector('#fits-save').addEventListener('click', () => {
        const n = addFits(splitFits(ta.value));
        if (n) { ta.value = ''; say(`Сохранено фитов: ${n}`); refresh(); }
        else say(ta.value.trim() ? 'Такой фит уже есть или текст не похож на фит (первая строка — [Корабль, Название])' : 'Вставьте текст фита');
    });
    listEl.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const card = b.closest('[data-fit]');
        const f = fits.find((x) => x.id === card.dataset.fit);
        if (!f) return;
        if (b.dataset.act === 'toggle') { f.open = !f.open; store(KEY, fits); render(); }
        if (b.dataset.act === 'check' && window.evepiFit) window.evepiFit.open(f.text, charSel.value);
        if (b.dataset.act === 'rename') {
            const name = card.querySelector('.fits-name');
            const inp = Object.assign(document.createElement('input'), { className: 'ct-input fits-rename', value: parse(f.text).title, maxLength: 60 });
            name.replaceWith(inp); inp.focus(); inp.select();
            let done = false;
            const finish = (ok) => {
                if (done) return; done = true;
                const v = inp.value.replace(/[\[\],\r\n]/g, ' ').trim();
                if (ok && v) {
                    const lines = f.text.replace(/\r/g, '').split('\n');
                    const i = lines.findIndex((l) => l.trim());
                    lines[i] = `[${parse(f.text).ship}, ${v}]`;
                    f.text = lines.join('\n');
                    store(KEY, fits);
                }
                render();
            };
            inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
            inp.addEventListener('blur', () => finish(true));
        }
        if (b.dataset.act === 'copy') {
            try { await navigator.clipboard.writeText(f.text); say('Фит скопирован — в игре: окно фитинга → «Импорт из буфера»'); } catch (err) { say('Не удалось скопировать'); }
        }
        if (b.dataset.act === 'del') {
            const p = parse(f.text);
            if (!window.confirm(`Удалить фит «${p.title || p.ship}»?`)) return;
            fits = fits.filter((x) => x !== f);
            store(KEY, fits); render();
        }
    });
    charSel.addEventListener('change', () => { store(CHAR_KEY, charSel.value); render(); checkAll(); });

    // при открытии вкладки — свежий список персонажей и итоги
    document.querySelectorAll('nav button[data-tab="fits"]').forEach((b) => b.addEventListener('click', () => { fillChars(); render(); checkAll(); }));
    fillChars();
    refresh();
    /* экран ожидания: только если загрузка данных игры затянулась (дольше ~2 с и ещё много впереди) */
    const sect = document.getElementById('fits');
    const wait = document.createElement('div');
    wait.className = 'fits-wait'; wait.hidden = true;
    wait.innerHTML = '<div class="fits-wait-box"><b>Загружаю данные игры</b><span class="fits-wait-txt"></span><i class="fits-wait-bar"><s></s></i><small>Один раз — дальше данные хранятся в браузере.</small></div>';
    sect.appendChild(wait);
    let waitStart = 0;
    document.addEventListener('evepi:dogma', (e) => {
        const { total, done } = e.detail;
        if (done >= total) { wait.hidden = true; waitStart = 0; return; }
        if (!waitStart) waitStart = Date.now();
        if (wait.hidden && (Date.now() - waitStart < 2000 || total - done < 80)) return;
        wait.hidden = false;
        wait.querySelector('.fits-wait-txt').textContent = `${done} из ${total}`;
        wait.querySelector('s').style.width = `${Math.round(done / total * 100)}%`;
    });
}());
