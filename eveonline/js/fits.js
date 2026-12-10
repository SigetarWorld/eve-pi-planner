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
    // как в окне фитинга: целые значения — с отбрасыванием дробной части, скорость — до десятых
    const floor = (v) => Math.floor(Number(v || 0) + 1e-9).toLocaleString('ru-RU');
    const mmss = (sec) => { const t = Math.floor(sec + 1e-9); const m = Math.floor(t / 60); return m ? `${m} мин ${t % 60} с` : `${t} с`; };
    function statsHtml(f, p) {
        const v = verdicts.get(`${f.id}|${charSel.value}`);
        const st = v && v.stats;
        if (!charSel.value) return '<p class="bd-dim fits-stat-note">Выберите персонажа — характеристики считаются по его навыкам.</p>';
        if (!v) return '<p class="bd-dim fits-stat-note">Считаю…</p>';
        if (!st) return '<p class="bd-dim fits-stat-note">Нет данных по персонажу или корабль не распознан.</p>';
        const used = (i) => (p.groups.length > 1 && p.groups[i] ? p.groups[i].length : null);
        const row = (label, val, cls = '') => `<div class="${cls}"><span>${label}</span><b>${val}</b></div>`;
        const slot = (label, i, total) => (total ? row(label, `${used(i) != null ? `${used(i)} / ` : ''}${fmt(total)}`) : '');
        const resRow = (label, pair, unit) => (pair ? row(label, `${fmt(pair[0], 2)} / ${fmt(pair[1], 2)} ${unit} <small>свободно ${fmt(pair[1] - pair[0], 2)}</small>`, pair[0] > pair[1] + 1e-6 ? 'is-short' : '') : '');
        const layers = [['Щит', 263, [271, 274, 273, 272]], ['Броня', 265, [267, 270, 269, 268]], ['Корпус', 9, [113, 110, 109, 111]]];
        const ehp = layers.reduce((sum, [, hp, rs]) => sum + st[hp] / (rs.reduce((x, r) => x + st[r], 0) / 4), 0);
        const resCells = (rs) => rs.map((r, i) => `<i class="fits-r fits-r${i}">${Math.floor((1 - st[r]) * 100 + 1e-9)}%</i>`).join('');
        const mass = st.propMass || st[4];
        const align = Math.log(4) * mass * st[70] / 1e6;
        const sens = Math.max(st[208], st[209], st[210], st[211]);
        return `<div class="fits-stats">
            <div class="fits-stat-g"><h5>Разъёмы</h5>${slot('Хай-слоты', 2, st[14])}${slot('Мид-слоты', 1, st[13])}${slot('Лоу-слоты', 0, st[12])}${slot('Риги', 3, st[1137])}
                ${st[102] ? row('Турели', fmt(st[102])) : ''}${st[101] ? row('Пусковые', fmt(st[101])) : ''}</div>
            <div class="fits-stat-g"><h5>Ресурсы</h5>${resRow('ЦПУ', v.cpu, 'тф')}${resRow('Реактор', v.pg, 'МВт')}
                ${row('Накопитель', `${floor(st[482])} ГДж`)}${row('Перезарядка', mmss(st[55] / 1000))}</div>
            <div class="fits-stat-g fits-stat-wide"><h5>Системы защиты <b>${floor(ehp)} ед. прочн.</b></h5>
                <div class="fits-res-h"><span></span><span>HP</span><i class="fits-r0">ЭМ</i><i class="fits-r1">Терм</i><i class="fits-r2">Кин</i><i class="fits-r3">Взрыв</i></div>
                ${layers.map(([n, hp, rs]) => `<div class="fits-res-row"><span>${n}</span><b>${floor(st[hp])}</b>${resCells(rs)}</div>`).join('')}
                ${row('Восстановление щита', `${floor(st[479] / 1000)} с`)}</div>
            <div class="fits-stat-g"><h5>Целеуказание</h5>${row('Дальность', `${fmt(st[76] / 1000, 2)} км`)}${row('Разрешение сенсоров', `${floor(st[564])} мм`)}
                ${row('Сила сенсоров', fmt(sens, 2))}${row('Сигнатура', `${floor(st.propSig || st[552])} м`)}${row('Макс. целей', fmt(st[192]))}</div>
            <div class="fits-stat-g"><h5>Ходовые характеристики</h5>${row(st.propVel ? 'Скорость с ускорителем' : 'Макс. скорость', `${fmt(st.propVel || st[37], 1)} м/с`)}
                ${st.propVel ? row('Без ускорителя', `${fmt(st[37], 1)} м/с`) : ''}${row('Масса', `${fmt(mass / 1000, 2)} т`)}${row('Инерция', `${fmt(st[70], 4)}x`)}
                ${row('Скорость варпа', `${fmt(st[600] * (st[1281] || 1), 2)} а.е./с`)}${row('Разгон до варпа', `${fmt(align, 2)} с`)}</div>
            <div class="fits-stat-g"><h5>Отсеки</h5>${row('Трюм', `${fmt(st[38], 1)} м³`)}${st[283] ? row('Отсек дронов', `${fmt(st[283], 1)} м³`) : ''}${st[1271] ? row('Канал дронов', `${fmt(st[1271])} Мбит/с`) : ''}</div>
        </div><p class="bd-dim fits-stat-note">Как в окне фитинга: по навыкам выбранного персонажа, ускоритель включён.</p>`;
    }
    const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];
    const dur = (min) => { const m = Math.round(min); const d = Math.floor(m / 1440); const h = Math.floor((m % 1440) / 60); return d ? `${d} д ${h} ч` : h ? `${h} ч ${m % 60} мин` : `${m % 60} мин`; };
    function upHtml(f) {
        const v = verdicts.get(`${f.id}|${charSel.value}`);
        if (!charSel.value) return '<p class="bd-dim fits-stat-note">Выберите персонажа — советы считаются по его навыкам.</p>';
        if (!v) return '<p class="bd-dim fits-stat-note">Считаю…</p>';
        if (v.noAccess || !v.skills) return '<p class="bd-dim fits-stat-note">Нет доступа к навыкам персонажа.</p>';
        const list = v.skills.filter((r) => r.must).concat(v.skills.filter((r) => !r.must));
        const total = list.reduce((a, r) => a + r.min, 0);
        const sp = list.reduce((a, r) => a + r.sp, 0);
        const opts = ['cpu', 'pg'].flatMap((k) => ((v.opts && v.opts[k]) || []).filter((x) => !x.skillId).map((x) => ({ ...x, k })));
        return `${list.length ? `<p class="fits-up-sum">Изучить ${list.length} · ${fmt(sp)} SP · ~${dur(total)}${list.some((r) => r.must) ? ' · <span class="fits-need">нужно</span> — без них фит не встанет' : ''}</p>
            <table class="fits-up"><thead><tr><th>Навык</th><th>Ур.</th><th>Время</th><th>Для чего</th></tr></thead><tbody>
            ${list.map((r) => `<tr${r.queued ? ' class="is-queued"' : ''}><td>${esc(r.name)}${r.must ? ' <span class="fits-need">нужно</span>' : ''}${r.queued ? ' <span class="fits-q">в очереди</span>' : ''}</td>
                <td class="num">${ROMAN[r.from]}→${ROMAN[r.to]}</td><td class="num">${dur(r.min)}</td><td class="fits-up-why">${esc(r.why)}</td></tr>`).join('')}
            </tbody></table>` : '<p class="fits-up-sum is-ok">✓ Все навыки, влияющие на этот фит, уже изучены.</p>'}
            ${opts.length ? `<h5 class="fits-up-h">Не хватает ${opts.some((x) => x.k === 'cpu') ? 'ЦПУ' : 'реактора'} — ещё варианты</h5>${opts.map((x) => `<div class="fits-up-opt${x.ok ? '' : ' is-weak'}"><span>${esc(x.what)}</span><b>+${fmt(x.gain, 2)} ${x.k === 'cpu' ? 'тф' : 'МВт'}</b><small>${esc(x.cost)}</small></div>`).join('')}` : ''}`;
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
        listEl.innerHTML = `<div class="fits-grid">${list.map(({ f, p }) => { const tab = ['stats', 'up'].includes(f.tab) ? f.tab : 'fit'; return `<article class="fits-card" data-fit="${esc(f.id)}">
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
                <button type="button" role="tab" data-act="tab" data-tab-k="up" aria-selected="${tab === 'up'}">Улучшение</button>
            </div>
            <div class="fits-body">${tab === 'fit' ? fitHtml(p) : tab === 'up' ? upHtml(f) : statsHtml(f, p)}</div>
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
                if (f.tab === 'up') card.querySelector('.fits-body').innerHTML = upHtml(f);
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

    window.evepiFits = { add(text) { const n = addFits(splitFits(text)); if (n) refresh(); return n; } };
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
