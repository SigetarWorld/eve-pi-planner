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
    /* ---------- бонусы корабля: тексты из игры (traits, EVE Ref), по-русски ---------- */
    const TRAITS_KEY = 'evepi.traits';
    const traits = load(TRAITS_KEY, {});
    async function traitsOf(id) {
        if (traits[id] !== undefined) return traits[id];
        const j = await fetch(`https://ref-data.everef.net/types/${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (!j) return null;
        const tr = j.traits;
        const txt = (b) => ({ v: b.bonus, u: b.unit_id, t: String((b.bonus_text && (b.bonus_text.ru || b.bonus_text.en)) || '').replace(/<[^>]+>/g, '') });
        traits[id] = tr ? { role: Object.values(tr.role_bonuses || {}).map(txt), misc: Object.values(tr.misc_bonuses || {}).map(txt),
            types: Object.fromEntries(Object.entries(tr.types || {}).map(([k, v]) => [k, Object.values(v).map(txt)])) } : null;
        store(TRAITS_KEY, traits);
        return traits[id];
    }
    const bnum = (v) => Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    const unitFmt = (b) => (b.v == null ? '' : b.u === 105 ? `${bnum(b.v)}%` : b.u === 104 ? `${bnum(b.v)}x` : b.u === 139 ? `+${bnum(b.v)}` : b.u === 1 ? `${bnum(b.v)} м` : bnum(b.v));
    async function shipBonusHtml(shipId) {
        const tr = await traitsOf(shipId);
        if (!tr) return '';
        const li = (list) => `<ul>${list.map((b) => `<li>${b.v != null ? `<b>${unitFmt(b)}</b> ` : ''}${esc(b.t)}</li>`).join('')}</ul>`;
        const skillParts = await Promise.all(Object.entries(tr.types).map(async ([k, list]) => {
            const t = window.evepiDogma ? await window.evepiDogma.typeOf(Number(k)) : null;
            return `<p class="fb-h">За каждый уровень навыка «${esc((t && t.n) || k)}»:</p>${li(list)}`;
        }));
        return `<div class="fits-bonus-g"><h5>Бонусы корабля</h5>${skillParts.join('')}
            ${tr.role.length ? `<p class="fb-h">Ролевые бонусы:</p>${li(tr.role)}` : ''}${tr.misc.length ? `<p class="fb-h">Особенности:</p>${li(tr.misc)}` : ''}</div>`;
    }
    function fillBonuses(scope) {
        scope.querySelectorAll('[data-bonus-ship]').forEach(async (el) => {
            if (el.dataset.done) return;
            el.dataset.done = '1';
            el.innerHTML = await shipBonusHtml(Number(el.dataset.bonusShip));
        });
    }
    window.evepiShipBonus = { fill: fillBonuses };
    const statsBody = (f, p) => statsHtml(f, p) + (ids[p.ship] ? `<div class="fits-bonus" data-bonus-ship="${ids[p.ship]}"></div>` : '');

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
    const sameShip = (ship) => fits.filter((f) => parse(f.text).ship === ship).length;
    /* ---------- дерево: папки (свои + «Сгенерированные»), фиты внутри; справа — выбранный фит ---------- */
    const TREE_KEY = 'evepi.fitTree';
    const tree = load(TREE_KEY, { folders: [], at: {}, sel: null });
    if (!tree.folders.some((x) => x.id === 'gen')) tree.folders.push({ id: 'gen', name: 'Сгенерированные', parent: null, sys: true, open: true });
    const saveTree = () => store(TREE_KEY, tree);
    const treeEl = root.querySelector('#fits-tree');
    const addBox = root.querySelector('#fits-add');
    const folderOf = (fid) => (tree.folders.some((x) => x.id === tree.at[fid]) ? tree.at[fid] : null);
    const kids = (pid) => tree.folders.filter((x) => (x.parent || null) === pid).sort((a, b) => (b.sys ? 1 : 0) - (a.sys ? 1 : 0) || a.name.localeCompare(b.name));
    const fitsIn = (pid) => fits.filter((f) => folderOf(f.id) === pid).map((f) => ({ f, p: parse(f.text) })).sort((a, b) => a.p.ship.localeCompare(b.p.ship) || a.p.title.localeCompare(b.p.title));
    const countIn = (pid) => fitsIn(pid).length + kids(pid).reduce((a, k) => a + countIn(k.id), 0);
    const isUnder = (id, anc) => { for (let x = tree.folders.find((f) => f.id === id); x; x = tree.folders.find((f) => f.id === x.parent)) if (x.id === anc) return true; return false; };
    const dot = (f) => { const v = verdicts.get(`${f.id}|${charSel.value}`); return !charSel.value || !v || v.noAccess ? '' : v.ok ? '<i class="ft-dot is-ok" title="доступен">✓</i>' : '<i class="ft-dot is-no" title="недоступен">✗</i>'; };
    function fitLeaf({ f, p }) {
        const sel = tree.sel && tree.sel.type === 'fit' && tree.sel.id === f.id;
        return `<div class="ft-row ft-fit${sel ? ' is-sel' : ''}" draggable="true" data-tfit="${esc(f.id)}">
            ${ids[p.ship] ? `<img src="https://images.evetech.net/types/${ids[p.ship]}/icon?size=32" alt="" width="20" height="20">` : '<span class="ft-noimg"></span>'}
            <span class="ft-name">${esc(p.title || 'без названия')}<small>${esc(p.ship)}</small></span><span class="ft-dotw">${dot(f)}</span></div>`;
    }
    function folderNode(fd) {
        const sel = tree.sel && tree.sel.type === 'folder' && tree.sel.id === fd.id;
        const inner = fd.open ? `<div class="ft-kids">${kids(fd.id).map(folderNode).join('')}${fitsIn(fd.id).map(fitLeaf).join('')}</div>` : '';
        return `<div class="ft-folder${fd.sys ? ' is-sys' : ''}" data-tfold="${esc(fd.id)}">
            <div class="ft-row ft-frow${sel ? ' is-sel' : ''}"${fd.sys ? '' : ' draggable="true"'} data-tdrop="${esc(fd.id)}">
                <button type="button" class="ft-caret" data-tact="toggle" aria-label="${fd.open ? 'Свернуть' : 'Развернуть'}">${fd.open ? '▾' : '▸'}</button>
                <span class="ft-name" data-tact="selfold">${fd.sys ? '⚙ ' : ''}${esc(fd.name)}</span><span class="ft-count">${countIn(fd.id)}</span>
                ${fd.sys ? '' : '<button type="button" class="ft-btn" data-tact="renfold" title="Переименовать">✎</button><button type="button" class="ft-btn" data-tact="delfold" title="Удалить папку (фиты останутся)">×</button>'}
            </div>${inner}</div>`;
    }
    function renderTree() {
        treeEl.innerHTML = `<div class="ft-root" data-tdrop="">${kids(null).map(folderNode).join('')}${fitsIn(null).map(fitLeaf).join('')}
            ${!fits.length ? '<p class="bd-dim ft-empty">Фитов пока нет.</p>' : ''}<div class="ft-rootdrop" data-tdrop="">перетащите сюда — в корень</div></div>`;
    }
    function cardHtml(f) {
        const p = parse(f.text);
        const tab = ['stats', 'up'].includes(f.tab) ? f.tab : 'fit';
        return `<article class="fits-card" data-fit="${esc(f.id)}">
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
            <div class="fits-body">${tab === 'fit' ? fitHtml(p) : tab === 'up' ? upHtml(f) : statsBody(f, p)}</div>
            <footer class="fits-act">
                <button type="button" class="bd-link" data-act="check" title="Навыки и фитинг для выбранного персонажа">Проверить</button>
                <button type="button" class="bd-link" data-act="copy">Копировать</button>
                <button type="button" class="bd-link" data-act="improve" title="Подобрать замены модулей, которые дают выигрыш">Улучшить</button>
                ${sameShip(p.ship) > 1 ? '<button type="button" class="bd-link" data-act="compare" title="Сравнить все фиты этого корабля">Сравнить</button>' : ''}
                <button type="button" class="bd-link fits-del" data-act="del">Удалить</button>
            </footer>
        </article>`;
    }
    function render() {
        renderTree();
        const sel = tree.sel;
        const f = sel && sel.type === 'fit' && fits.find((x) => x.id === sel.id);
        if (f) { listEl.innerHTML = cardHtml(f); fillBonuses(listEl); return; }
        const fd = sel && sel.type === 'folder' && tree.folders.find((x) => x.id === sel.id);
        if (fd) {
            const list = fitsIn(fd.id);
            listEl.innerHTML = `<div class="ft-view"><h3 class="ft-view-h">${esc(fd.name)} <small>${list.length} фитов</small></h3>
                ${list.length ? list.map(({ f: x, p }) => `<button type="button" class="ft-view-row" data-open="${esc(x.id)}">${ids[p.ship] ? `<img src="https://images.evetech.net/types/${ids[p.ship]}/render?size=64" alt="" width="40" height="40">` : ''}<span><b>${esc(p.title || 'без названия')}</b><small>${esc(p.ship)}</small></span><span class="fits-verdict">${verdictHtml(x)}</span></button>`).join('')
                    : `<p class="bd-dim">${fd.sys ? 'Сюда попадают фиты, сохранённые из генератора.' : 'Папка пуста — перетащите сюда фиты слева или нажмите «+ Фит».'}</p>`}</div>`;
            return;
        }
        if (!fits.length) { addBox.hidden = false; listEl.innerHTML = ''; return; }
        listEl.innerHTML = '<p class="bd-dim fits-empty">Выберите фит или папку слева.</p>';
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
            const leaf = treeEl.querySelector(`[data-tfit="${CSS.escape(f.id)}"] .ft-dotw`);
            if (leaf) leaf.innerHTML = dot(f);
            listEl.querySelectorAll(`[data-open="${CSS.escape(f.id)}"] .fits-verdict`).forEach((el) => { el.innerHTML = verdictHtml(f); });
            const card = listEl.querySelector(`[data-fit="${CSS.escape(f.id)}"]`);
            if (card) {
                card.querySelector('.fits-verdict').innerHTML = verdictHtml(f);
                if (f.tab === 'stats') { card.querySelector('.fits-body').innerHTML = statsBody(f, parse(f.text)); fillBonuses(card); }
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
    function addFits(texts, folder) {
        let added = 0; let last = null;
        texts.forEach((t) => {
            const s = sig(t);
            if (!s || !/^\[[^\]]+\]/.test(s)) return;
            if (fits.some((f) => sig(f.text) === s)) return;
            const id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            fits.push({ id, text: String(t).replace(/\r/g, '').trim(), added: Date.now() });
            if (folder) tree.at[id] = folder;
            added++; last = id;
        });
        store(KEY, fits);
        if (last && folder !== 'gen') tree.sel = { type: 'fit', id: last };
        saveTree();
        return added;
    }
    // несколько фитов подряд в одном тексте — каждый с новой строки «[Корабль, Название]»
    const splitFits = (text) => String(text).replace(/\r/g, '').split(/\n(?=\s*\[[^\]\n]+,[^\]\n]*\]\s*$)/m);
    root.querySelector('#fits-save').addEventListener('click', () => {
        const n = addFits(splitFits(ta.value), selFolder());
        if (n) { ta.value = ''; say(`Сохранено фитов: ${n}`); addBox.hidden = true; refresh(); }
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
        if (b.dataset.act === 'compare') openCompare(parse(f.text).ship);
        if (b.dataset.act === 'improve') openImprove(f);
        if (b.dataset.act === 'del') {
            const p = parse(f.text);
            if (!window.confirm(`Удалить фит «${p.title || p.ship}»?`)) return;
            fits = fits.filter((x) => x !== f);
            delete tree.at[f.id];
            tree.sel = folderOf(f.id) ? { type: 'folder', id: folderOf(f.id) } : null;
            store(KEY, fits); saveTree(); render();
        }
    });
    charSel.addEventListener('change', () => { store(CHAR_KEY, charSel.value); render(); checkAll(); });

    /* ---------- сравнение фитов одного корабля ---------- */
    const cmp = document.createElement('div');
    cmp.className = 'ct-modal'; cmp.hidden = true;
    cmp.setAttribute('role', 'dialog'); cmp.setAttribute('aria-modal', 'true');
    cmp.innerHTML = '<div class="ct-modal-box cmp-box"><h3 class="ct-modal-title"></h3><div class="cmp-out"></div><button type="button" class="ct-modal-close" aria-label="Закрыть">×</button></div>';
    document.body.appendChild(cmp);
    const cmpOut = cmp.querySelector('.cmp-out');
    cmp.querySelector('.ct-modal-close').addEventListener('click', () => { cmp.hidden = true; });
    cmp.addEventListener('click', (e) => { if (e.target === cmp) cmp.hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !cmp.hidden) cmp.hidden = true; });
    // группы модулей — чтобы объяснить, откуда разница
    const KIND = [
        ['урон', /Magnetic Field|Gyrostabilizer|Heat Sink|Ballistic Control|Drone Damage|Collision Accelerator|Calefaction|Rigor|Burst Aerator|Tracking|Guidance|Entropic|Vorton/i],
        ['прочность', /Shield Extender|Steel Plates|Plates|Hardener|Shield Amplifier|Membrane|Damage Control|Reinforcer|Field Extender|Trimark|Armor Pump|Adaptive|Bulkhead/i],
        ['ремонт', /Shield Booster|Armor Repairer|Boost Amplifier|Nano Pump|Nanobot|Solidifier|Hull Repairer|Shield Recharger|Purger/i],
        ['скорость', /Afterburner|Microwarpdrive|Nanofiber|Overdrive|Inertial|Polycarbon|Auxiliary Thrusters|Hyperspatial|Low Friction/i],
        ['накопитель', /Cap Recharger|Capacitor Power Relay|Cap Battery|Capacitor Flux|Capacitor Control|Cap Booster|Semiconductor/i],
        ['цпу', /Co-Processor|Processor Overclocking/i],
        ['реактор', /Reactor Control|Power Diagnostic|Micro Auxiliary|Ancillary Current/i],
        ['копка', /Miner|Mining|Harvester|Strip/i],
    ];
    const kindOf = (n) => (KIND.find(([, re]) => re.test(n)) || ['прочее'])[0];
    const ROWS = [
        { k: 'dps', l: 'Урон', hi: true, f: (x) => `${num(x.dps)} dps`, kind: 'урон', skip: (L) => L.every((x) => !x.dps) },
        { k: 'range', l: 'Дальность', text: true, f: (x) => x.range || '—', skip: (L) => L.every((x) => !x.range) },
        { k: 'ehp', l: 'Запас прочности', hi: true, f: (x) => `${num(x.ehp)} ед.`, kind: 'прочность' },
        { k: 'rep', l: 'Ремонт', hi: true, f: (x) => `${num(x.rep, 1)} ед./с`, kind: 'ремонт', skip: (L) => L.every((x) => !x.rep) },
        { k: 'passive', l: 'Пассивный щит', hi: true, f: (x) => `${num(x.passive, 1)} ед./с`, kind: 'прочность', skip: (L) => L.every((x) => x.passive < 5) },
        { k: 'capm', l: 'Накопитель', hi: true, f: (x) => (x.cap.stable ? 'стабилен' : `не стабилен (−${num(x.cap.use - x.cap.peak, 1)} ГДж/с)`), kind: 'накопитель' },
        { k: 'vel', l: 'Скорость', hi: true, f: (x) => `${num(x.vel)} м/с`, kind: 'скорость' },
        { k: 'align', l: 'Разгон до варпа', hi: false, f: (x) => `${num(x.align, 1)} с`, kind: 'скорость' },
        { k: 'cpuf', l: 'ЦПУ свободно', hi: true, f: (x) => `${num(x.cpuf, 1)} тф`, kind: 'цпу' },
        { k: 'pgf', l: 'Реактор свободно', hi: true, f: (x) => `${num(x.pgf, 1)} МВт`, kind: 'реактор' },
        { k: 'cost', l: 'Стоимость', hi: false, f: (x) => `${window.evepiFitGen.isk(x.cost)} ISK`, kind: 'стоимость' },
        { k: 'mining', l: 'Копка', hi: true, f: (x) => `${num(x.mining, 1)} м³/мин`, kind: 'копка', skip: (L) => L.every((x) => !x.mining) },
    ];
    const num = (v, d = 0) => Number(v || 0).toLocaleString('ru-RU', { maximumFractionDigits: d });
    const pct = (a, b) => (b ? Math.round((a - b) / Math.abs(b) * 100) : 0);
    async function openCompare(ship) {
        const list = fits.filter((f) => parse(f.text).ship === ship);
        cmp.querySelector('.ct-modal-title').textContent = `Сравнение фитов: ${ship}`;
        cmp.hidden = false;
        if (!window.evepiFitGen) { cmpOut.innerHTML = '<p class="bd-dim">Расчёт недоступен.</p>'; return; }
        cmpOut.innerHTML = '<p class="bd-dim">Считаю характеристики…</p>';
        const cid = charSel.value;
        let stats;
        try { stats = await Promise.all(list.map((f) => window.evepiFitGen.statsOfText(f.text, cid))); }
        catch (e) { cmpOut.innerHTML = '<p class="bd-dim">Не удалось получить навыки персонажа.</p>'; return; }
        const L = list.map((f, i) => ({ f, p: parse(f.text), st: stats[i] })).filter((x) => x.st);
        L.forEach((x) => { const s2 = x.st; s2.cpuf = s2.cpu[1] - s2.cpu[0]; s2.pgf = s2.pg[1] - s2.pg[0]; s2.capm = s2.cap.peak - s2.cap.use; s2.fits = s2.cpuf >= -1e-6 && s2.pgf >= -1e-6; });
        const rows = ROWS.filter((r) => !(r.skip && r.skip(L.map((x) => x.st))));
        // лучший / худший по каждой строке
        const marks = rows.map((r) => {
            if (r.text) return null;
            const vals = L.map((x) => x.st[r.k]);
            const best = r.hi ? Math.max(...vals) : Math.min(...vals); const worst = r.hi ? Math.min(...vals) : Math.max(...vals);
            const spread = Math.abs(best - worst) / (Math.abs(best) || 1);
            return { best, worst, on: spread > 0.02 };
        });
        // состав: модули сверх общего у всех фитов
        const counts = L.map((x) => { const m = new Map(); x.st.mods.forEach((n) => m.set(n, (m.get(n) || 0) + 1)); return m; });
        const allNames = [...new Set(counts.flatMap((m) => [...m.keys()]))];
        const common = new Map(allNames.map((n) => [n, Math.min(...counts.map((m) => m.get(n) || 0))]));
        const extra = (i) => allNames.map((n) => [n, (counts[i].get(n) || 0) - common.get(n)]).filter(([, c]) => c > 0);
        const nameOf = (x) => x.p.title || 'без названия';
        const verdict = (i) => {
            const me = L[i]; const plus = []; const minus = [];
            rows.forEach((r, ri) => {
                const m = marks[ri]; if (!m || !m.on) return;
                const v = me.st[r.k];
                const others = L.filter((_, j) => j !== i).map((x) => x.st[r.k]);
                const next = r.hi ? Math.max(...others) : Math.min(...others);
                const why = extra(i).filter(([n]) => kindOf(n) === r.kind).map(([n, c]) => `${c}× ${n}`).join(', ');
                const unit = r.k === 'cpuf' ? 'тф' : 'МВт';
                if (v === m.best) {
                    if (r.k === 'capm') { if (me.st.cap.stable) plus.push(`накопитель стабилен${why ? ` — за счёт ${why}` : ''}`); else plus.push('накопитель держится дольше'); return; }
                    if (r.k === 'cpuf' || r.k === 'pgf') { if (v - next >= 1) plus.push(`больше свободного ${r.k === 'cpuf' ? 'ЦПУ' : 'реактора'}: +${num(v - next, 1)} ${unit}${why ? ` — за счёт ${why}` : ''}`); return; }
                    if (r.k === 'cost') { if (Math.abs(pct(v, next)) >= 5) plus.push(`дешевле на ${window.evepiFitGen.isk(next - v)} ISK (${Math.abs(pct(v, next))}%) — меньше потеря при сливе`); return; }
                    if (Math.abs(pct(v, next)) >= 5) plus.push(`${r.l.toLowerCase()} ${r.hi ? 'выше' : 'быстрее'} на ${Math.abs(pct(v, next))}%${why ? ` — за счёт ${why}` : ''}`);
                } else if (v === m.worst) {
                    if (r.k === 'capm') { if (!me.st.cap.stable) minus.push('накопитель не стабилен'); return; }
                    if (r.k === 'cpuf' || r.k === 'pgf') { if (m.best - v >= 1) minus.push(`меньше свободного ${r.k === 'cpuf' ? 'ЦПУ' : 'реактора'}: −${num(m.best - v, 1)} ${unit}`); return; }
                    if (r.k === 'rep' && !v) { minus.push('нет активного ремонта'); return; }
                    if (r.k === 'cost') { if (Math.abs(pct(v, m.best)) >= 5) minus.push(`дороже на ${window.evepiFitGen.isk(v - m.best)} ISK (+${Math.abs(pct(v, m.best))}%)`); return; }
                    if (Math.abs(pct(v, m.best)) >= 5) minus.push(`${r.l.toLowerCase()} ${r.hi ? 'ниже' : 'медленнее'} на ${Math.abs(pct(v, m.best))}%`);
                }
            });
            if (!me.st.fits) minus.unshift('не встаёт: не хватает ЦПУ или реактора');
            return { plus, minus };
        };
        const winners = rows.filter((r, ri) => marks[ri] && marks[ri].on && ['dps', 'ehp', 'rep', 'vel', 'mining'].includes(r.k))
            .map((r) => { const ri = rows.indexOf(r); const w = L.find((x) => x.st[r.k] === marks[ri].best); return `${r.l}: <b>${esc(nameOf(w))}</b>`; });
        const score = L.map((x, i) => verdict(i).plus.length - verdict(i).minus.length);
        const top = score.indexOf(Math.max(...score));
        cmpOut.innerHTML = `${L.length < list.length ? '<p class="bd-dim">Часть фитов не удалось посчитать (корабль или модули не распознаны).</p>' : ''}
            <div class="cmp-wrap"><table class="cmp-table"><thead><tr><th></th>${L.map((x) => `<th>${esc(nameOf(x))}</th>`).join('')}</tr></thead><tbody>
            ${rows.map((r, ri) => `<tr><td>${r.l}</td>${L.map((x) => { const m = marks[ri]; const v = x.st[r.k]; const cls = m && m.on ? (v === m.best ? 'is-best' : v === m.worst ? 'is-worst' : '') : ''; return `<td class="${cls}">${r.f(x.st)}</td>`; }).join('')}</tr>`).join('')}
            <tr><td>Отличия в составе</td>${L.map((x, i) => `<td class="cmp-diff">${extra(i).map(([n, c]) => `<div>+${c}× ${esc(n)}</div>`).join('') || '<span class="bd-dim">—</span>'}</td>`).join('')}</tr>
            </tbody></table></div>
            <h4 class="cmp-h">Оценка</h4>
            ${winners.length ? `<p class="cmp-win">Лучший — ${winners.join(' · ')}${L.length > 1 && score[top] > 0 ? `. В целом сильнее: <b>${esc(nameOf(L[top]))}</b>` : ''}</p>` : '<p class="cmp-win">Фиты почти одинаковые.</p>'}
            <div class="cmp-verd">${L.map((x, i) => { const v = verdict(i); return `<div><b>${esc(nameOf(x))}</b>
                ${v.plus.length ? `<ul class="is-plus">${v.plus.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
                ${v.minus.length ? `<ul class="is-minus">${v.minus.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
                ${!v.plus.length && !v.minus.length ? '<p class="bd-dim">Без заметных отличий.</p>' : ''}</div>`; }).join('')}</div>
            <p class="bd-dim cmp-note">По навыкам выбранного персонажа, модули включены. Зелёным — лучшее значение, красным — худшее.</p>`;
    }

    /* ---------- улучшение фита ---------- */
    const imp = document.createElement('div');
    imp.className = 'ct-modal'; imp.hidden = true;
    imp.setAttribute('role', 'dialog'); imp.setAttribute('aria-modal', 'true');
    imp.innerHTML = `<div class="ct-modal-box cmp-box"><h3 class="ct-modal-title"></h3>
        <div class="imp-bar"><label>Что важнее <select class="ct-input imp-pref"><option value="">Авто</option><option value="balance">Баланс</option><option value="dps">Урон</option><option value="tank">Выживаемость</option><option value="speed">Скорость</option><option value="mining">Копка</option></select></label>
        <label>Стоимость <select class="ct-input imp-cost"><option value="0.5">Учитывать</option><option value="1.5">Важна (дешевле лучше)</option><option value="0">Не важна</option></select></label>
        <label>Не дороже, млн ISK <input type="number" min="0" step="10" class="ct-input imp-limit" placeholder="без лимита"></label>
        <button type="button" class="btn card-add imp-go">Улучшить</button></div>
        <div class="imp-out"></div><button type="button" class="ct-modal-close" aria-label="Закрыть">×</button></div>`;
    document.body.appendChild(imp);
    const impOut = imp.querySelector('.imp-out');
    imp.querySelector('.ct-modal-close').addEventListener('click', () => { imp.hidden = true; });
    imp.addEventListener('click', (e) => { if (e.target === imp) imp.hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !imp.hidden) imp.hidden = true; });
    let impFit = null; let impRes = null;
    const SLOT_RU = { low: 'Лоу', mid: 'Мид', high: 'Хай', rig: 'Риг', sub: 'Подсистема' };
    function openImprove(f) {
        impFit = f; impRes = null;
        imp.querySelector('.ct-modal-title').textContent = `Улучшение фита: ${parse(f.text).ship} · ${parse(f.text).title || 'без названия'}`;
        impOut.innerHTML = '<p class="bd-dim">Генератор по очереди пробует заменить каждый модуль (лоу, мид, риги) на другие подходящие и оставляет замену, только если точный расчёт показывает выигрыш. Оружие и груз не трогает.</p>';
        imp.hidden = false;
    }
    imp.querySelector('.imp-go').addEventListener('click', async () => {
        if (!impFit || !window.evepiFitGen) return;
        const go = imp.querySelector('.imp-go'); go.disabled = true;
        impOut.innerHTML = '<p class="bd-dim imp-prog">Считаю…</p>';
        try {
            impRes = await window.evepiFitGen.improveText(impFit.text, charSel.value, imp.querySelector('.imp-pref').value, (n, t, kind) => {
                const el = impOut.querySelector('.imp-prog'); if (el) el.textContent = kind === 'цены' ? `Загружаю цены в 4 хабах: ${n} из ${t}` : `Проверено вариантов: ${n} из ~${t}`;
            }, { costWeight: Number(imp.querySelector('.imp-cost').value), limit: Number(imp.querySelector('.imp-limit').value) * 1e6 });
            renderImprove();
        } catch (e) { impOut.innerHTML = `<p class="bd-dim">Не получилось: ${esc(e && e.message || e)}</p>`; }
        go.disabled = false;
    });
    function renderImprove() {
        const r = impRes; const a = r.before; const b = r.after;
        const tank = (x) => x.ehp + 60 * (x.rep + (x.passive > 5 ? x.passive : 0));
        const row = (l, x, y, f, hi = true) => { const d = y - x; const good = hi ? d > 1e-6 : d < -1e-6; const bad = hi ? d < -1e-6 : d > 1e-6;
            return `<tr><td>${l}</td><td>${f(x)}</td><td class="${good ? 'is-best' : bad ? 'is-worst' : ''}">${f(y)}</td></tr>`; };
        const capT = (x) => (x.cap.stable ? 'стабилен' : 'не стабилен');
        const isk = window.evepiFitGen.isk;
        impOut.innerHTML = !r.changes.length
            ? `<p>Лучше не нашлось: для цели «${esc(r.pref)}»${r.costWeight ? ' с учётом стоимости' : ''}${r.limit ? ` и лимита ${isk(r.limit)} ISK` : ''} каждая замена одного модуля из доступных персонажу не даёт выигрыша.</p>
               <p class="bd-dim">Стоимость фита сейчас: ${isk(a.cost)} ISK (${window.evepiFitGen.HUBS.map((h) => `${h.name} ${a.costHubs[h.name] == null ? '—' : isk(a.costHubs[h.name])}`).join(' · ')})</p>`
            : `<p class="cmp-win">Цель: <b>${esc(r.pref)}</b>${r.costWeight ? ' с учётом стоимости' : ''}${r.limit ? ` · лимит ${isk(r.limit)} ISK` : ''} · замен: ${r.changes.length}</p>
            <table class="cmp-table"><thead><tr><th></th><th>Было</th><th>Стало</th></tr></thead><tbody>
                ${a.dps || b.dps ? row('Урон', a.dps, b.dps, (x) => `${num(x)} dps`) : ''}
                ${row('Запас прочности', a.ehp, b.ehp, (x) => `${num(x)} ед.`)}
                ${a.rep || b.rep ? row('Ремонт', a.rep, b.rep, (x) => `${num(x, 1)} ед./с`) : ''}
                ${row('Прочность за минуту боя', tank(a), tank(b), (x) => `${num(x)} ед.`)}
                <tr><td>Накопитель</td><td>${capT(a)}</td><td class="${b.cap.stable && !a.cap.stable ? 'is-best' : !b.cap.stable && a.cap.stable ? 'is-worst' : ''}">${capT(b)}</td></tr>
                ${row('Скорость', a.vel, b.vel, (x) => `${num(x)} м/с`)}
                ${a.mining || b.mining ? row('Копка', a.mining, b.mining, (x) => `${num(x, 1)} м³/мин`) : ''}
                ${row('Стоимость (дешевле по хабам)', a.cost, b.cost, (x) => `${isk(x)} ISK`, false)}
                ${window.evepiFitGen.HUBS.map((h) => row(`&nbsp;&nbsp;${h.name}`, a.costHubs[h.name], b.costHubs[h.name], (x) => (x == null ? 'нет в продаже' : `${isk(x)}`), false)).join('')}
                ${row('ЦПУ свободно', a.cpu[1] - a.cpu[0], b.cpu[1] - b.cpu[0], (x) => `${num(x, 1)} тф`)}
                ${row('Реактор свободно', a.pg[1] - a.pg[0], b.pg[1] - b.pg[0], (x) => `${num(x, 1)} МВт`)}
            </tbody></table>
            <h4 class="cmp-h">Что заменено и почему</h4>
            <ol class="imp-list">${r.changes.map((c) => `<li><span class="bd-dim">${SLOT_RU[c.slot] || c.slot}:</span> ${esc(c.from)} → <b>${esc(c.to)}</b> — ${esc(window.evepiFitGen.whyText(c.before, c.after))}</li>`).join('')}</ol>
            <pre class="gen-eft">${esc(r.text)}</pre>
            <div class="imp-acts"><button type="button" class="btn card-add" data-imp="new">Сохранить как новый</button><button type="button" class="btn card-add" data-imp="replace">Заменить мой фит</button><button type="button" class="bd-link" data-imp="copy">Копировать</button></div>`;
    }
    impOut.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-imp]'); if (!b || !impRes) return;
        if (b.dataset.imp === 'new') { addFits([impRes.text], folderOf(impFit.id)); refresh(); b.textContent = 'Сохранено ✓'; }
        if (b.dataset.imp === 'replace') { impFit.text = impRes.text.replace(/ \(улучш\.\)\]/, ']'); verdicts.clear(); store(KEY, fits); refresh(); b.textContent = 'Заменено ✓'; }
        if (b.dataset.imp === 'copy') { try { await navigator.clipboard.writeText(impRes.text); b.textContent = 'Скопировано ✓'; } catch (err) { /* */ } }
    });

    /* ---------- дерево: клики, папки, перетаскивание ---------- */
    const selFolder = () => (tree.sel && tree.sel.type === 'folder' ? tree.sel.id : tree.sel && tree.sel.type === 'fit' ? folderOf(tree.sel.id) : null);
    function renameFolder(fd, el) {
        const inp = Object.assign(document.createElement('input'), { className: 'ct-input ft-rename', value: fd.name, maxLength: 40 });
        el.replaceWith(inp); inp.focus(); inp.select();
        let done = false;
        const finish = (ok) => { if (done) return; done = true; const v = inp.value.trim(); if (ok && v) { fd.name = v; saveTree(); } render(); };
        inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
        inp.addEventListener('blur', () => finish(true));
    }
    root.querySelector('#fits-new-folder').addEventListener('click', () => {
        const parent = selFolder();
        const fd = { id: 'd' + Date.now().toString(36), name: 'Новая папка', parent: parent === 'gen' ? null : parent, open: true };
        tree.folders.push(fd);
        const par = tree.folders.find((x) => x.id === fd.parent); if (par) par.open = true;
        tree.sel = { type: 'folder', id: fd.id }; saveTree(); render();
        const el = treeEl.querySelector(`[data-tfold="${fd.id}"] .ft-name`); if (el) renameFolder(fd, el);
    });
    root.querySelector('#fits-add-btn').addEventListener('click', () => {
        addBox.hidden = false; ta.focus();
        const fd = tree.folders.find((x) => x.id === selFolder());
        addBox.querySelector('.fits-add-to').textContent = `Сохранится в: ${fd ? fd.name : 'корень'}`;
    });
    root.querySelector('#fits-add-cancel').addEventListener('click', () => { addBox.hidden = true; });
    treeEl.addEventListener('click', (e) => {
        const leaf = e.target.closest('[data-tfit]');
        if (leaf) { tree.sel = { type: 'fit', id: leaf.dataset.tfit }; saveTree(); render(); return; }
        const fold = e.target.closest('[data-tfold]');
        if (!fold) return;
        const fd = tree.folders.find((x) => x.id === fold.dataset.tfold);
        const act = (e.target.closest('[data-tact]') || {}).dataset;
        const a = act && act.tact;
        if (a === 'toggle') { fd.open = !fd.open; saveTree(); renderTree(); return; }
        if (a === 'renfold') { renameFolder(fd, fold.querySelector('.ft-name')); return; }
        if (a === 'delfold') {
            const n = countIn(fd.id);
            if (!window.confirm(`Удалить папку «${fd.name}»?${n ? ` Её фиты (${n}) и вложенные папки перейдут на уровень выше.` : ''}`)) return;
            tree.folders.forEach((x) => { if (x.parent === fd.id) x.parent = fd.parent || null; });
            Object.keys(tree.at).forEach((k) => { if (tree.at[k] === fd.id) { if (fd.parent) tree.at[k] = fd.parent; else delete tree.at[k]; } });
            tree.folders = tree.folders.filter((x) => x !== fd);
            tree.sel = fd.parent ? { type: 'folder', id: fd.parent } : null; saveTree(); render(); return;
        }
        if (e.target.closest('.ft-frow')) { tree.sel = { type: 'folder', id: fd.id }; if (!fd.open) fd.open = true; saveTree(); render(); }
    });
    treeEl.addEventListener('dblclick', (e) => {
        const fold = e.target.closest('.ft-frow'); if (!fold || !e.target.closest('.ft-name')) return;
        const fd = tree.folders.find((x) => x.id === fold.closest('[data-tfold]').dataset.tfold);
        if (fd && !fd.sys) renameFolder(fd, fold.querySelector('.ft-name'));
    });
    listEl.addEventListener('click', (e) => { const o = e.target.closest('[data-open]'); if (o) { tree.sel = { type: 'fit', id: o.dataset.open }; saveTree(); render(); } });
    let drag = null;
    treeEl.addEventListener('dragstart', (e) => {
        const leaf = e.target.closest('[data-tfit]'); const fr = e.target.closest('.ft-frow');
        drag = leaf ? { type: 'fit', id: leaf.dataset.tfit } : fr ? { type: 'folder', id: fr.closest('[data-tfold]').dataset.tfold } : null;
        if (!drag) return;
        e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.id);
        treeEl.classList.add('is-dragging');
    });
    treeEl.addEventListener('dragend', () => { drag = null; treeEl.classList.remove('is-dragging'); treeEl.querySelectorAll('.is-over').forEach((x) => x.classList.remove('is-over')); });
    const dropTarget = (e) => e.target.closest('[data-tdrop]');
    treeEl.addEventListener('dragover', (e) => {
        const t = dropTarget(e); if (!drag || !t) return;
        const to = t.dataset.tdrop || null;
        if (drag.type === 'folder' && to && (to === drag.id || isUnder(to, drag.id))) return;
        e.preventDefault();
        treeEl.querySelectorAll('.is-over').forEach((x) => x.classList.remove('is-over'));
        t.classList.add('is-over');
    });
    treeEl.addEventListener('drop', (e) => {
        const t = dropTarget(e); if (!drag || !t) return;
        e.preventDefault();
        const to = t.dataset.tdrop || null;
        if (drag.type === 'fit') { if (to) tree.at[drag.id] = to; else delete tree.at[drag.id]; }
        else if (!(to && (to === drag.id || isUnder(to, drag.id)))) { const fd = tree.folders.find((x) => x.id === drag.id); if (fd) fd.parent = to; }
        const par = tree.folders.find((x) => x.id === to); if (par) par.open = true;
        drag = null; treeEl.classList.remove('is-dragging');   // dragend придёт уже на удалённый узел
        saveTree(); render();
    });

    window.evepiFits = { add(text, opt = {}) { const n = addFits(splitFits(text), opt.folder || null); if (n) refresh(); return n; }, list: () => fits.map((f) => ({ id: f.id, text: f.text })) };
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
