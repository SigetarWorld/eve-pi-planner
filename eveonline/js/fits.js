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
    const fmt = (v, d = 0) => Number(v || 0).toLocaleString('ru-RU', { maximumFractionDigits: d });
    function statsHtml(f, p) {
        const v = verdicts.get(`${f.id}|${charSel.value}`);
        const st = v && v.stats;
        if (!charSel.value) return '<p class="bd-dim fits-stat-note">Выберите персонажа — характеристики считаются по его навыкам.</p>';
        if (!v) return '<p class="bd-dim fits-stat-note">Считаю…</p>';
        if (!st) return '<p class="bd-dim fits-stat-note">Нет данных по персонажу или корабль не распознан.</p>';
        const used = (i) => (p.groups.length > 1 && p.groups[i] ? p.groups[i].length : null);
        const slot = (label, i, total) => (total ? `<div><span>${label}</span><b>${used(i) != null ? `${used(i)} / ` : ''}${fmt(total)}</b></div>` : '');
        const res = (label, pair, unit, d) => (pair ? `<div class="${pair[0] > pair[1] + 1e-6 ? 'is-short' : ''}"><span>${label}</span><b>${fmt(pair[0], d)} / ${fmt(pair[1], d)} ${unit}</b></div>` : '');
        const row = (label, val, unit, d = 0) => (val ? `<div><span>${label}</span><b>${fmt(val, d)} ${unit}</b></div>` : '');
        const align = st[4] && st[70] ? Math.log(4) * st[4] * st[70] / 1e6 : 0;
        return `<div class="fits-stats">
            <div class="fits-stat-g"><h5>Разъёмы</h5>${slot('Хай-слоты', 2, st[14])}${slot('Мид-слоты', 1, st[13])}${slot('Лоу-слоты', 0, st[12])}${slot('Риги', 3, st[1137])}
                ${row('Турели', st[102], '')}${row('Пусковые', st[101], '')}</div>
            <div class="fits-stat-g"><h5>Ресурсы</h5>${res('CPU', v.cpu, 'тф', 2)}${res('Энергосеть', v.pg, 'МВт', 2)}
                ${row('Накопитель', st[482], 'ГДж')}${row('Перезарядка накопителя', st[55] / 1000, 'с', 1)}</div>
            <div class="fits-stat-g"><h5>Защита</h5>${row('Щит', st[263], 'HP')}${row('Броня', st[265], 'HP')}${row('Корпус', st[9], 'HP')}</div>
            <div class="fits-stat-g"><h5>Движение</h5>${row('Макс. скорость', st[37], 'м/с', 1)}${row('Время разгона до варпа', align, 'с', 2)}${row('Сигнатура', st[552], 'м')}</div>
            <div class="fits-stat-g"><h5>Захват цели</h5>${row('Дальность', st[76] / 1000, 'км', 1)}${row('Разрешение сенсоров', st[564], 'мм')}</div>
            <div class="fits-stat-g"><h5>Отсеки</h5>${row('Трюм', st[38], 'м³', 1)}${row('Отсек дронов', st[283], 'м³')}${row('Канал дронов', st[1271], 'Мбит/с')}</div>
        </div><p class="bd-dim fits-stat-note">По навыкам выбранного персонажа, модули без активации — как в окне фитинга.</p>`;
    }
    function fitHtml(p) {
        const sec = (i) => (p.groups.length === 1 ? 'Модули' : SECTIONS[i] || 'Слоты');
        return `<div class="fits-mods">${p.groups.map((g, i) => !g.length ? '' : `<div class="fits-sec"><div class="fits-sec-h">${sec(i)} <span>${g.length}</span></div>
            ${g.map((m) => `<div class="fits-mod">${icon(m.name)}<span>${esc(m.name)}${m.charge ? `<small>${esc(m.charge)}</small>` : ''}</span></div>`).join('')}</div>`).join('')}
            ${p.cargo.length ? `<div class="fits-sec"><div class="fits-sec-h">Дроны и груз <span>${p.cargo.length}</span></div>${p.cargo.map((m) => `<div class="fits-mod">${icon(m.name)}<span>${esc(m.name)}</span><b>×${m.qty}</b></div>`).join('')}</div>` : ''}
        </div>`;
    }
    function render() {
        if (!fits.length) { listEl.innerHTML = '<p class="bd-dim fits-empty">Фитов пока нет — вставьте фит слева и нажмите «Сохранить».</p>'; return; }
        const list = fits.map((f) => ({ f, p: parse(f.text) })).sort((a, b) => a.p.ship.localeCompare(b.p.ship) || a.p.title.localeCompare(b.p.title));
        listEl.innerHTML = `<div class="fits-grid">${list.map(({ f, p }) => { const tab = f.tab === 'stats' ? 'stats' : 'fit'; return `<article class="fits-card" data-fit="${esc(f.id)}">
            <header class="fits-card-head">
                ${ids[p.ship] ? `<img class="fits-ship-img" src="https://images.evetech.net/types/${ids[p.ship]}/render?size=64" alt="" width="44" height="44">` : '<span class="fits-ship-img"></span>'}
                <div class="fits-titles">
                    <span class="fits-ship-name">${esc(p.ship || 'Корабль?')}</span>
                    <span class="fits-name-row"><span class="fits-name">${esc(p.title || 'без названия')}</span><button type="button" class="fits-ren" data-act="rename" title="Переименовать" aria-label="Переименовать">✎</button></span>
                </div>
                <span class="fits-verdict">${verdictHtml(f)}</span>
            </header>
            <div class="fits-tabs" role="tablist">
                <button type="button" role="tab" data-act="tab" data-tab-k="fit" aria-selected="${tab === 'fit'}">Фит</button>
                <button type="button" role="tab" data-act="tab" data-tab-k="stats" aria-selected="${tab === 'stats'}">Характеристики</button>
            </div>
            <div class="fits-body">${tab === 'fit' ? fitHtml(p) : statsHtml(f, p)}</div>
            <footer class="fits-act">
                <button type="button" class="bd-link" data-act="check" title="Навыки и фитинг для выбранного персонажа">Проверить</button>
                <button type="button" class="bd-link" data-act="copy">Копировать</button>
                <button type="button" class="bd-link fits-del" data-act="del">Удалить</button>
            </footer>
        </article>`; }).join('')}</div>`;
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
            const card = listEl.querySelector(`[data-fit="${CSS.escape(f.id)}"]`);
            if (card) {
                card.querySelector('.fits-verdict').innerHTML = verdictHtml(f);
                if (f.tab === 'stats') card.querySelector('.fits-body').innerHTML = statsHtml(f, parse(f.text));
            }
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
        if (b.dataset.act === 'tab') { f.tab = b.dataset.tabK; store(KEY, fits); render(); }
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
