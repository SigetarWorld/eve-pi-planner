/* «Производство» → выбранные чертежи и их сборка.

   В дереве чертежей слева у каждого чертежа галочка (как в списках
   персонажей). Отмеченные чертежи попадают вправо, в «Выбранные
   чертежи» (у каждого — число прогонов), а ниже строится «Сборка» —
   дерево: продукт → материалы → материалы материалов… Материал,
   который сам делается по чертежу (производство или реакция), можно
   раскрыть; сырьё (минералы, луна, PI и т. п.) — листья. Внизу —
   «Итого сырьё»: сумма всех листьев.

   Данные — EVE Ref (ref-data.everef.net): /blueprints/{id} (материалы и
   продукты по активностям) и /types/{id} (название по‑русски и каким
   чертежом предмет делается). Эффективность чертежей (ME) и бонусы
   структур не учитываются — количества базовые.

   Выбор хранится в localStorage (evepi.prodBuild). */
(function () {
    'use strict';

    const host = document.getElementById('prod-build');
    const treeList = document.getElementById('prod-tree-list');
    if (!host || !treeList) return;

    const REF = 'https://ref-data.everef.net';
    const KEY = 'evepi.prodBuild';
    const MAX_DEPTH = 8;
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (n) => Math.round(n).toLocaleString('ru-RU');
    const icon = (id, bp) => `https://images.evetech.net/types/${id}/${bp ? 'bp' : 'icon'}?size=32`;

    let picked = [];
    try { picked = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { picked = []; }
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(picked)); } catch (e) { /* без памяти */ } };
    const isPicked = (id) => picked.some((p) => p.id === id);

    /* ---------- данные EVE Ref (с кэшем и без повторных запросов) ---------- */
    const cache = new Map();
    function getJson(path) {
        if (!cache.has(path)) {
            cache.set(path, fetch(REF + path).then((r) => (r.ok ? r.json() : null)).catch(() => null));
        }
        return cache.get(path);
    }
    const typeOf = (id) => getJson(`/types/${id}`);
    const bpOf = (id) => getJson(`/blueprints/${id}`);
    const nameOf = (t, id) => (t && t.name && (t.name.ru || t.name.en)) || `#${id}`;
    const vals = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);

    /* чем делается предмет: первый чертёж с производством или реакцией */
    async function makerOf(typeId) {
        const t = await typeOf(typeId);
        const pb = vals(t && t.produced_by_blueprints).find((b) => b.blueprint_activity === 'manufacturing' || b.blueprint_activity === 'reaction');
        if (!pb) return null;
        const bp = await bpOf(pb.blueprint_type_id);
        const act = bp && bp.activities && bp.activities[pb.blueprint_activity];
        if (!act) return null;
        const out = vals(act.products).find((p) => p.type_id === typeId);
        return { bpId: pb.blueprint_type_id, act: pb.blueprint_activity, perRun: (out && out.quantity) || 1, mats: vals(act.materials) };
    }

    /* узел дерева сборки: { id, name, qty, runs, bpId, act, kids[] } */
    async function buildNode(typeId, qty, depth, path) {
        const t = await typeOf(typeId);
        const node = { id: typeId, name: nameOf(t, typeId), qty, kids: [] };
        if (depth >= MAX_DEPTH || path.has(typeId)) return node;
        const mk = await makerOf(typeId);
        if (!mk || !mk.mats.length) return node;
        node.runs = Math.ceil(qty / mk.perRun);
        node.bpId = mk.bpId;
        node.act = mk.act;
        const next = new Set(path).add(typeId);
        node.kids = await Promise.all(mk.mats.map((m) => buildNode(m.type_id, m.quantity * node.runs, depth + 1, next)));
        return node;
    }

    /* корень — сам выбранный чертёж: его продукт × прогоны */
    async function buildRoot(p) {
        const bp = await bpOf(p.id);
        const actName = bp && bp.activities && (bp.activities.manufacturing ? 'manufacturing' : bp.activities.reaction ? 'reaction' : null);
        if (!actName) return { id: p.id, name: p.name, qty: 0, kids: [], bad: true };
        const act = bp.activities[actName];
        const prod = vals(act.products)[0];
        const runs = Math.max(1, p.runs || 1);
        const t = prod ? await typeOf(prod.type_id) : null;
        const node = { id: prod ? prod.type_id : p.id, name: prod ? nameOf(t, prod.type_id) : p.name, qty: (prod ? prod.quantity : 1) * runs, runs, bpId: p.id, act: actName, kids: [] };
        const path = new Set([node.id]);
        node.kids = await Promise.all(vals(act.materials).map((m) => buildNode(m.type_id, m.quantity * runs, 1, path)));
        return node;
    }

    /* ---------- вывод ---------- */
    const ACT = { manufacturing: 'производство', reaction: 'реакция' };
    /* две пометки слева от ингредиента (когда склады проверены):
       ✓ — в наличии нужное количество на все прогоны;
       ⚒ — на его изготовление есть все прямые материалы (хоть одного не хватает — пусто);
       ▤ — чертёж этого ингредиента есть у кого-то из персонажей;
       у сырья (не делается по чертежу) второй и третьей пометки нет. */
    const kidPath = (path, k) => (path ? path + '>' : '') + k.id;
    /* Пометки слева от ингредиента:
       ✓ — в наличии нужное количество; нажатие = «собрано» (только когда в наличии хватает;
           у собранного — снять отметку); ⚒ — хватает материалов; ▤ — есть чертёж;
       → — вынести этап отдельно (у сборного ингредиента с чертежом). */
    /* Склад распределяется по веткам по очереди (сначала основная сборка,
       потом этапы), чтобы одни и те же единицы не засчитывались дважды.
       alloc: «колонка|путь» → сколько досталось этой строке. Если строка
       закрыта складом целиком, её материалы не тратятся (только проверяются). */
    let alloc = new Map();
    /* «есть на складе»: сборный ингредиент, которого на складе хватает целиком,
       считается собранным сам — ветка свернута, его сырьё не нужно */
    let autoDone = new Map();          // колонка → Set(путей)
    const autoOf = (col) => autoDone.get(col) || new Set();
    const doneOf = (q, col) => new Set([...(q.done || []), ...autoOf(col)]);
    function allocate(cols) {
        alloc = new Map();
        autoDone = new Map();
        if (!have) return;
        const pool = new Map();
        const take = (id, need, consume) => {
            if (!pool.has(id)) pool.set(id, haveOf(id));
            const got = Math.min(pool.get(id), need);
            if (consume) pool.set(id, pool.get(id) - got);
            return got;
        };
        cols.forEach(({ col, root, done, skip }) => {
            const walk = (n, path, consume) => n.kids.forEach((k) => {
                const kp = kidPath(path, k);
                if (done.has(kp)) return;
                const got = take(k.id, k.qty, consume);
                alloc.set(col + '|' + kp, got);
                if (k.kids.length && got >= k.qty) { if (!autoDone.has(col)) autoDone.set(col, new Set()); autoDone.get(col).add(kp); }
                if (skip.has(kp)) return;                 // ветка собирается в своём этапе
                walk(k, kp, consume && got < k.qty);
            });
            walk(root, '', true);
        });
    }
    const gotOf = (col, path, id) => (alloc.has(col + '|' + path) ? alloc.get(col + '|' + path) : haveOf(id));
    function marksHtml(n, path, done, col, isDone, split) {
        const canCollect = n.kids.length > 0;
        if (isDone && autoOf(col).has(path) && !((picked[col] && picked[col].done) || []).includes(path)) {
            return `<span class="bd-mark bd-mark-stock on is-done is-auto" data-tip="Есть на складе нужное количество
Собирать не нужно">✓</span>`;
        }
        if (isDone) {
            return `<button type="button" class="bd-mark bd-mark-stock bd-mark-btn on is-done" data-bd-done="${col}" data-path="${esc(path)}" data-tip="Собрано\nНажмите, чтобы вернуть в сборку">✓</button>`;
        }
        let out = '';
        if (have) {
            const inStock = gotOf(col, path, n.id) >= n.qty;
            const tip = inStock ? (canCollect ? 'В наличии нужное количество\nНажмите — отметить собранным' : 'В наличии нужное количество') : 'В наличии не хватает';
            out += canCollect && inStock
                ? `<button type="button" class="bd-mark bd-mark-stock bd-mark-btn on" data-bd-done="${col}" data-path="${esc(path)}" data-tip="${tip}">✓</button>`
                : `<span class="bd-mark bd-mark-stock${inStock ? ' on' : ''}" data-tip="${tip}">✓</span>`;
            // собранная часть считается имеющейся
            if (canCollect) {
                const craftable = n.kids.every((k) => done.has(kidPath(path, k)) || gotOf(col, kidPath(path, k), k.id) >= k.qty);
                out += `<span class="bd-mark bd-mark-craft${craftable ? ' on' : ''}" data-tip="${craftable ? 'Все материалы для изготовления есть' : 'Для изготовления хватает не всех материалов'}">⚒</span>`;
            }
            if (n.bpId) out += bpMark(n.bpId);
        }
        if (canCollect && n.bpId) {
            out += `<button type="button" class="bd-mark bd-mark-btn bd-mark-split${split ? ' on' : ''}" data-bd-split="${col}" data-path="${esc(path)}" data-bp="${n.bpId}" data-runs="${n.runs || 1}" data-name="${esc(n.name)}" data-tip="${split ? 'Этап собирается отдельно\nНажмите — подсветить его колонку' : 'Вынести этап и собирать отдельно'}">→</button>`;
        }
        return out;
    }
    /* третья пометка — чертёж ингредиента: есть у кого-то из отмеченных (где угодно) */
    function bpMark(bpId) {
        const list = (haveBp && haveBp.get(bpId)) || [];
        const tip = list.length
            ? 'Чертёж есть\n' + list.map((x) => `${x.name}: ${x.copy ? 'копия' : 'оригинал'}`).join('\n')
            : 'Чертежа нет ни у кого из персонажей';
        return `<span class="bd-mark bd-mark-bp${list.length ? ' on' : ''}" data-tip="${esc(tip)}">▤</span>`;
    }
    /* Сборка по этапам: промежуточный ингредиент можно отметить «собрано».
       Его ветка сворачивается, его сырьё не входит в «Сырьё», а у родителя
       он считается имеющимся. Хранится в picked[i].done — пути от корня (id>id>…). */
    function nodeHtml(n, depth, path, done, col) {
        const isDone = depth > 0 && done.has(path);
        // этап внутри этапа — тоже этап основной сборки, путь от её корня
        const cur = picked[col];
        const parent = cur && cur.stage && mainOf(cur) ? mainOf(cur) : cur;
        const full = cur && cur !== parent ? cur.path + '>' + path : path;
        const split = depth > 0 && n.kids.length && n.bpId && !isDone && parent
            && picked.some((q) => q.stage && q.parent === parent.id && q.path === full);
        const row = `<span class="bd-row">
            ${depth > 0 ? marksHtml(n, path, done, col, isDone, split) : ''}
            <img src="${icon(n.id)}" alt="" width="24" height="24" loading="lazy">
            ${depth > 0 && n.bpId ? `<span class="bd-name bd-name-bp" role="button" tabindex="0" data-bd-addbp="${n.bpId}" data-name="${esc(n.name)}" data-tip="${esc(n.name)}
Нажмите — открыть его чертёж отдельной сборкой">${esc(n.name)}</span>`
                : `<span class="bd-name">${esc(n.name)}</span>`}
            <span class="bd-qty">× ${num(n.qty)}</span>
            ${depth > 0 && !isDone ? haveHtml(n.id, n.qty, gotOf(col, path, n.id)) : ''}
        </span>`;
        if (!n.kids.length || isDone || split) return `<li class="bd-leaf${isDone ? ' is-done' : ''}${split ? ' is-split' : ''}">${row}</li>`;
        // свёрнутость ветки запоминается у чертежа (picked[col].fold: путь → открыта ли)
        const fold = picked[col] && picked[col].fold;
        const isOpen = fold && path in fold ? fold[path] : depth < 2;
        return `<li><details${isOpen ? ' open' : ''} data-fold="${esc(path)}" data-fold-col="${col}"><summary>${row}</summary>
            <ul class="bd-tree">${n.kids.map((k) => nodeHtml(k, depth + 1, kidPath(path, k), done, col)).join('')}</ul></details></li>`;
    }
    function leaves(n, acc, done, path, skip) {
        if (path && ((done && done.has(path)) || (skip && skip.has(path)))) return acc;
        if (!n.kids.length) { const a = acc.get(n.id) || { id: n.id, name: n.name, qty: 0 }; a.qty += n.qty; acc.set(n.id, a); }
        n.kids.forEach((k) => leaves(k, acc, done, kidPath(path, k), skip));
        return acc;
    }

    /* Вкладки справа: «Сборка» (дерево по каждому показанному чертежу,
       карточки рядом — можно сравнивать 2 и больше) и «Итого сырьё»
       (сумма по показанным чертежам). Выбранные чертежи — плашками в
       строку: нажатие на плашку показывает/скрывает её сборку. */
    const shown = () => picked.filter((p) => p.on !== false);
    const groupOf = (id) => getJson(`/groups/${id}`);

    /* сырьё чертежа по группам (Минералы, Лунные материалы, Планетарка…):
       внутри группы — по количеству, группы — по алфавиту */
    /* пути вынесенных этапов относительно корня колонки p */
    function splitSet(p) {
        const main = p.stage ? mainOf(p) : p;
        if (!main) return new Set();
        const pre = p.stage ? p.path + '>' : '';
        return new Set(stagesOf(main).filter((q) => q !== p && q.path.startsWith(pre)).map((q) => q.path.slice(pre.length)));
    }
    async function rawGroups(root, p, auto) {
        const done = new Set([...((p && p.done) || []), ...(auto || [])]);
        const skip = splitSet(p);
        const raw = [...(root.kids.length ? leaves(root, new Map(), done, '', skip) : new Map()).values()];
        // сколько ещё того же сырья уходит в вынесенные этапы (общая потребность)
        if (skip.size) {
            const all = leaves(root, new Map(), done, '', null);
            raw.forEach((x) => { const a = all.get(x.id); if (a && a.qty > x.qty) x.inStages = a.qty - x.qty; });
            all.forEach((a, id) => { if (!raw.some((x) => x.id === id)) raw.push({ id, name: a.name, qty: 0, inStages: a.qty }); });
        }
        const byGroup = new Map();
        await Promise.all(raw.map(async (x) => {
            const t = await typeOf(x.id);
            const gid = t && t.group_id;
            const g = gid ? await groupOf(gid) : null;
            const gname = (g && g.name && (g.name.ru || g.name.en)) || 'Прочее';
            if (!byGroup.has(gname)) byGroup.set(gname, []);
            byGroup.get(gname).push(x);
        }));
        return [...byGroup.entries()]
            .sort((a, b) => a[0].localeCompare(b[0], 'ru'))
            .map(([name, items]) => ({ name, items: items.sort((a, b) => b.qty - a.qty) }));
    }

    /* Строка «Персонажи» над выбранными чертежами: те, у кого стоит галочка
       в списке «Персонажи» вкладки (evepi.prodHidden — кого НЕ показывать).
       По их складам и навыкам дальше ищем компоненты для сборки. */
    function prodChars() {
        let hidden = [];
        try { hidden = (JSON.parse(localStorage.getItem('evepi.prodHidden')) || []).map(Number); } catch (e) { hidden = []; }
        const all = typeof eveChars === 'function' ? eveChars() : [];
        return all.filter((c) => !hidden.includes(Number(c.characterId)));
    }
    function charsRow() {
        const list = prodChars();
        const chips = list.map((c) => {
            const far = awayChars.has(c.characterName);
            return `<span class="bd-chip is-on bd-char${far ? ' is-away' : ''}" data-charid="${Number(c.characterId)}"${far ? ' data-tip="Не в регионе сборки — у него ищем только чертежи"' : ''}>
            <img src="https://images.evetech.net/characters/${Number(c.characterId)}/portrait?size=32" alt="" width="24" height="24">
            <span class="bd-pick-name">${esc(c.characterName || 'Персонаж')}</span>${far ? '<span class="bd-away">только чертежи</span>' : ''}</span>`;
        }).join('');
        return `<div class="bd-panel">
            ${haveNote ? `<p class="bd-have-note">${esc(haveNote)}</p>` : ''}
            <div class="bd-chips">${chips || '<span class="bd-dim">Отметьте персонажей в списке «Персонажи» вверху вкладки.</span>'}</div>
        </div>`;
    }
    document.addEventListener('evepi:prodchars', () => { refreshHave(); if (place.systemId) fillStations(); });

    /* ---------- Место сборки и поиск компонентов на складах ----------
       Регион, система и завод сборки — в панели вкладки (#bd-region, #bd-system, #bd-station).
       Склады отмеченных персонажей (ESI assets, всё: станции, структуры,
       контейнеры, корабли) смотрим только в выбранном регионе: у каждого
       предмета поднимаемся по контейнерам до станции/структуры/системы,
       по ней узнаём систему и регион. Итог — have: typeId → [{имя, кол-во}].
       Станции региона и регионы систем кэшируются в localStorage. */
    const ESI = 'https://esi.evetech.net/latest';
    const PLACE_KEY = 'evepi.prodPlace';
    const regionSel = document.getElementById('bd-region');
    const stationSel = document.getElementById('bd-station');
    let place = {};
    try { place = JSON.parse(localStorage.getItem(PLACE_KEY)) || {}; } catch (e) { place = {}; }
    const savePlace = () => { try { localStorage.setItem(PLACE_KEY, JSON.stringify(place)); } catch (e) { /* */ } };
    const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
    const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };
    const esiGet = (path) => fetch(`${ESI}${path}${path.includes('?') ? '&' : '?'}datasource=tranquility`).then((r) => (r.ok ? r.json() : null)).catch(() => null);

    let have = null;            // typeId → [{ name, qty }] в регионе сборки; null — ещё не считали
    let haveBp = null;          // чертёж → [{ name, copy }]
    let awayChars = new Set();  // персонажи вне региона сборки
    let haveNote = '';

    async function regionIdByName(name) {
        const map = lsGet('evepi.regionIds') || {};
        if (map[name]) return map[name];
        const r = await fetch(`${ESI}/universe/ids/?datasource=tranquility`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': 'en' }, body: JSON.stringify([name]) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
        const id = r && r.regions && r.regions[0] && r.regions[0].id;
        if (id) { map[name] = id; lsSet('evepi.regionIds', map); }
        return id || 0;
    }

    /* системы региона: регион → созвездия → системы (+имена), кэш 30 дней */
    async function regionSystems(regionId) {
        const key = 'evepi.regionSystems.' + regionId;
        const cached = lsGet(key);
        if (cached && Date.now() - cached.at < 30 * 864e5) return cached.list;
        const reg = await esiGet(`/universe/regions/${regionId}/`);
        if (!reg) return [];
        const cons = await Promise.all((reg.constellations || []).map((c) => esiGet(`/universe/constellations/${c}/`)));
        const ids = cons.filter(Boolean).flatMap((c) => c.systems || []);
        const list = [];
        for (let i = 0; i < ids.length; i += 900) {
            // eslint-disable-next-line no-await-in-loop
            const nm = await fetch(`${ESI}/universe/names/?datasource=tranquility`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids.slice(i, i + 900)) }).then((x) => (x.ok ? x.json() : [])).catch(() => []);
            nm.forEach((x) => list.push({ id: x.id, name: x.name }));
        }
        list.sort((a, b) => a.name.localeCompare(b.name));
        lsSet(key, { at: Date.now(), list });
        return list;
    }

    /* заводы системы: станции NPC с производством (услуга factory) + структуры,
       где у отмеченных персонажей лежат вещи (их знаем по складам) */
    /* Структуры игроков: ESI не даёт список по системе, поэтому знаем только те,
       где у персонажей есть имущество (активы) или шли работы на производство.
       Запоминаем в evepi.structs: id → { name, system, type }. */
    const knownStructures = new Map(Object.entries(lsGet('evepi.structs') || {}).map(([k, v]) => [Number(k), v]));
    const saveStructs = () => lsSet('evepi.structs', Object.fromEntries(knownStructures));
    const STRUCT_KIND = {
        35825: ['Raitaru', 'ec'], 35826: ['Azbel', 'ec'], 35827: ['Sotiyo', 'ec'],
        35835: ['Athanor', 'ref'], 35836: ['Tatara', 'ref'],
        35832: ['Astrahus', 'cit'], 35833: ['Fortizar', 'cit'], 35834: ['Keepstar', 'cit'],
        47512: ['Fortizar', 'cit'], 47513: ['Fortizar', 'cit'], 47514: ['Fortizar', 'cit'], 47515: ['Fortizar', 'cit'], 47516: ['Fortizar', 'cit'], 40340: ['Keepstar', 'cit'],
    };
    async function resolveStructure(id, charId) {
        if (knownStructures.has(id) && knownStructures.get(id).type) return knownStructures.get(id);
        try {
            const st = await eveFetchJson(`${ESI}/universe/structures/${id}/?datasource=tranquility`, {}, charId);
            const v = { name: st.name, system: st.solar_system_id, type: st.type_id };
            knownStructures.set(id, v);
            saveStructs();
            return v;
        } catch (e) { return null; }
    }
    /* структуры, где персонажи запускали работы (в т.ч. завершённые) — раз в 10 минут */
    let jobsScanAt = 0;
    async function discoverStructures() {
        const chars = prodChars();
        if (!chars.length || Date.now() - jobsScanAt < 10 * 60000) return;
        jobsScanAt = Date.now();
        await Promise.all(chars.map(async (c) => {
            const cid = Number(c.characterId);
            let jobs = [];
            try { jobs = await eveFetchJson(`${ESI}/characters/${cid}/industry/jobs/?datasource=tranquility&include_completed=true`, {}, cid) || []; } catch (e) { jobs = []; }
            const ids = new Set();
            jobs.forEach((j) => [j.facility_id, j.station_id, j.output_location_id].forEach((x) => { if (x > 1e12) ids.add(x); }));
            await Promise.all([...ids].map((id) => resolveStructure(id, cid)));
        }));
    }
    async function systemFactories(systemId) {
        const key = 'evepi.sysFactories.' + systemId;
        let npc = null;
        const cached = lsGet(key);
        if (cached && Date.now() - cached.at < 30 * 864e5) npc = cached.list;
        if (!npc) {
            const sys = await esiGet(`/universe/systems/${systemId}/`);
            const sts = await Promise.all(((sys && sys.stations) || []).map((id) => esiGet(`/universe/stations/${id}/`)));
            npc = sts.filter(Boolean).map((st) => ({ id: st.station_id, name: st.name, factory: (st.services || []).includes('factory') }));
            npc.sort((a, b) => a.name.localeCompare(b.name));
            lsSet(key, { at: Date.now(), list: npc });
        }
        const own = [...knownStructures.entries()].filter(([, v]) => v.system === systemId).map(([id, v]) => {
            const k = STRUCT_KIND[v.type] || [];
            return { id, name: v.name, structure: true, kind: k[1] || 'other', typeName: k[0] || '', factory: k[1] === 'ec' || k[1] === 'ref' };
        });
        return own.concat(npc);
    }

    /* регион системы (кэш) */
    const sysRegion = lsGet('evepi.sysRegion') || {};
    async function regionOfSystem(sysId) {
        if (sysRegion[sysId]) return sysRegion[sysId];
        const sys = await esiGet(`/universe/systems/${sysId}/`);
        const con = sys && await esiGet(`/universe/constellations/${sys.constellation_id}/`);
        const rid = con && con.region_id;
        if (rid) { sysRegion[sysId] = rid; lsSet('evepi.sysRegion', sysRegion); }
        return rid || 0;
    }
    const locSystem = new Map();     // станция/структура → система (в памяти)
    async function systemOfLocation(locId, type, charId) {
        if (locSystem.has(locId)) return locSystem.get(locId);
        let sys = 0;
        if (type === 'solar_system') sys = locId;
        else if (locId >= 60000000 && locId < 64000000) { const st = await esiGet(`/universe/stations/${locId}/`); sys = st ? st.system_id : 0; }
        else if (locId > 1e12) {
            try {
                const st = await resolveStructure(locId, charId);
                sys = st ? st.system : 0;
            } catch (e) { sys = 0; }
        }
        locSystem.set(locId, sys);
        return sys;
    }

    const assetCache = new Map();    // charId → { at, items }
    async function charAssets(c, force) {
        const id = Number(c.characterId);
        const old = assetCache.get(id);
        if (!force && old && Date.now() - old.at < 10 * 60000) return old.items;
        const items = [];
        for (let page = 1; page <= 50; page++) {
            // eslint-disable-next-line no-await-in-loop
            const part = await eveFetchJson(`${ESI}/characters/${id}/assets/?datasource=tranquility&page=${page}`, {}, id);
            items.push(...part);
            if (part.length < 1000) break;
        }
        assetCache.set(id, { at: Date.now(), items });
        return items;
    }

    let haveSeq = 0;
    async function loadHave(force) {
        const my = ++haveSeq;
        if (!place.regionId) { have = null; haveNote = 'Выберите место сборки — регион, где искать компоненты на складах.'; return; }
        const chars = prodChars();
        if (!chars.length) { have = null; haveNote = 'Отметьте персонажей — по их складам ищем компоненты.'; return; }
        haveNote = 'Ищу компоненты на складах…';
        const res = new Map();
        const bps = new Map();          // чертёж → [{ name, copy }] — у всех персонажей, где угодно
        const away = new Set();         // персонажи не в регионе сборки: у них ищем только чертежи
        /* чертежи, которые ищем: выбранные + всех промежуточных ингредиентов дерева */
        const pickedIds = new Set(picked.map((p) => p.id));
        const walk = (n) => { if (n.bpId) pickedIds.add(n.bpId); n.kids.forEach(walk); };
        (await Promise.all(picked.map(buildRoot))).forEach(walk);
        if (my !== haveSeq) return;
        const fails = [];
        await Promise.all(chars.map(async (c) => {
            let items;
            try { items = await charAssets(c, force); } catch (e) { fails.push(c.characterName); return; }
            /* где персонаж сейчас (нужно право esi-location.read_location.v1;
               без него считаем, что он в регионе — ищем как раньше) */
            let inRegion = true;
            const sc = c.scopes ? (Array.isArray(c.scopes) ? c.scopes : String(c.scopes).split(/\s+/)) : [];
            if (sc.includes('esi-location.read_location.v1')) {
                try {
                    const loc = await eveFetchJson(`${ESI}/characters/${Number(c.characterId)}/location/?datasource=tranquility`, {}, Number(c.characterId));
                    const rid = loc && loc.solar_system_id ? await regionOfSystem(loc.solar_system_id) : 0;
                    if (rid && rid !== place.regionId) { inRegion = false; away.add(c.characterName); }
                } catch (e) { /* место неизвестно — считаем, что в регионе */ }
            }
            // чертежи выбранных — у любого персонажа и в любом месте
            items.forEach((it) => {
                if (!pickedIds.has(it.type_id)) return;
                const list = bps.get(it.type_id) || [];
                list.push({ name: c.characterName, copy: !!it.is_blueprint_copy || it.quantity === -2 });
                bps.set(it.type_id, list);
            });
            if (!inRegion) return;          // не в регионе — материалы у него не ищем
            const byId = new Map(items.map((it) => [it.item_id, it]));
            // корень предмета: поднимаемся по контейнерам/кораблям
            const top = (it) => { let x = it; for (let k = 0; k < 10 && x.location_type === 'item' && byId.has(x.location_id); k++) x = byId.get(x.location_id); return x; };
            const tops = new Map();
            items.forEach((it) => { const t = top(it); tops.set(it.item_id, t); });
            const regOfLoc = new Map();
            const sysOfLoc = new Map();
            await Promise.all([...new Set([...tops.values()].map((t) => t.location_id + '|' + t.location_type))].map(async (k) => {
                const [loc, type] = k.split('|');
                const sys = await systemOfLocation(Number(loc), type, Number(c.characterId));
                sysOfLoc.set(Number(loc), sys);
                regOfLoc.set(Number(loc), sys ? await regionOfSystem(sys) : 0);
            }));
            items.forEach((it) => {
                const t = tops.get(it.item_id);
                if (regOfLoc.get(t.location_id) !== place.regionId) return;
                if (it.is_blueprint_copy) return;
                const list = res.get(it.type_id) || [];
                const row = list.find((r) => r.name === c.characterName);
                const r = row || { name: c.characterName, id: Number(c.characterId), qty: 0, bySys: new Map() };
                if (!row) list.push(r);
                r.qty += it.quantity;
                const sid = sysOfLoc.get(t.location_id) || 0;
                r.bySys.set(sid, (r.bySys.get(sid) || 0) + it.quantity);
                res.set(it.type_id, list);
            });
        }));
        if (my !== haveSeq) return;
        // названия систем для подсказки «есть у персонажа»
        const sids = new Set();
        res.forEach((list) => list.forEach((r) => r.bySys.forEach((q, sid) => sids.add(sid))));
        const names = new Map(await Promise.all([...sids].map(async (sid) => [sid, sid ? await sysName(sid) : ''])));
        res.forEach((list) => list.forEach((r) => {
            r.where = [...r.bySys.entries()].sort((a, b) => b[1] - a[1]).map(([sid, q]) => ({ sys: names.get(sid) || '?', qty: q }));
        }));
        if (my !== haveSeq) return;
        have = res;
        haveBp = bps;
        awayChars = away;
        haveNote = fails.length ? `Нет доступа к складам: ${fails.join(', ')} (нужен вход заново).` : '';
    }
    const haveOf = (id) => (have && have.get(id) ? have.get(id).reduce((s, r) => s + r.qty, 0) : 0);
    // «Имя: 50 000 · Jita» (лежит в нескольких системах — каждая отдельно)
    const haveTip = (id) => (have && have.get(id) ? have.get(id).map((r) => (r.where && r.where.length > 1
        ? `${r.name}: ${num(r.qty)}\n` + r.where.map((w) => `   ${w.sys}: ${num(w.qty)}`).join('\n')
        : `${r.name}: ${num(r.qty)}${r.where && r.where[0] ? ' · ' + r.where[0].sys : ''}`)).join('\n') : '');
    /* у кого есть: портреты персонажей (без текста — строка не переносится);
       при наведении — сколько у кого, всего и сколько ещё нужно */
    function haveHtml(id, need, got) {
        if (!have) return '';
        const rows = have.get(id) || [];
        if (!rows.length) return '';
        const n = haveOf(id);
        const g = got == null ? n : got;
        const tip = `Есть у персонажей\n` + haveTip(id) + `\nВсего: ${num(n)} из ${num(need)}`
            + (g < n ? `\nНа эту строку: ${num(g)} — остальное занято другими ветками` : '')
            + (g < need ? ` · нужно ещё ${num(need - g)}` : '');
        return `<span class="bd-who ${g >= need ? 'ok' : 'part'}" data-tip="${esc(tip)}">${rows.map((r) => `<img src="https://images.evetech.net/characters/${r.id}/portrait?size=32" alt="${esc(r.name)}" width="18" height="18">`).join('')}</span>`;
    }

    /* строка «Чертёж: есть у …» в колонке сборки */
    function bpLine(id) {
        if (!haveBp) return '';
        const list = haveBp.get(id) || [];
        if (!list.length) return '<div class="bd-bp bd-bp-none">Чертежа нет ни у кого из персонажей</div>';
        const who = list.map((x) => `${esc(x.name)} <i>${x.copy ? 'копия' : 'оригинал'}</i>`).join(', ');
        return `<div class="bd-bp">Чертёж есть: ${who}</div>`;
    }

    /* списки региона и станции */
    function fillRegions() {
        const names = (typeof JUMP_REGIONS !== 'undefined' ? JUMP_REGIONS : []).filter((n) => !/^(A821-A|J7HZ-F|Pochven|UUA-F4)$/.test(n));
        regionSel.innerHTML = '<option value="">— регион —</option>' + names.map((n) => `<option${n === place.regionName ? ' selected' : ''}>${esc(n)}</option>`).join('');
    }
    const systemSel = document.getElementById('bd-system');
    async function fillSystems() {
        if (!place.regionId) { systemSel.innerHTML = '<option value="">— система —</option>'; systemSel.disabled = true; return; }
        systemSel.disabled = true;
        systemSel.innerHTML = '<option value="">загрузка систем…</option>';
        const list = await regionSystems(place.regionId);
        systemSel.innerHTML = '<option value="">— система —</option>' + list.map((x) => `<option value="${x.id}"${x.id === place.systemId ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
        systemSel.disabled = false;
    }
    async function fillStations() {
        if (!place.systemId) { stationSel.innerHTML = '<option value="">— завод —</option>'; stationSel.disabled = true; return; }
        stationSel.disabled = true;
        stationSel.innerHTML = '<option value="">загрузка заводов…</option>';
        await discoverStructures().catch(() => {});
        const list = await systemFactories(place.systemId);
        const grp = (f) => list.filter(f);
        const ec = grp((x) => x.kind === 'ec');
        const ref = grp((x) => x.kind === 'ref');
        const cit = grp((x) => x.structure && x.kind !== 'ec' && x.kind !== 'ref');
        const npcF = grp((x) => !x.structure && x.factory);
        const npcN = grp((x) => !x.structure && !x.factory);
        const opt = (x) => `<option value="${x.id}"${x.id === place.stationId ? ' selected' : ''}>${x.structure ? '◆ ' : ''}${x.typeName ? esc(x.typeName) + ' · ' : ''}${esc(x.name)}</option>`;
        const og = (label, arr) => (arr.length ? `<optgroup label="${label}">${arr.map(opt).join('')}</optgroup>` : '');
        stationSel.innerHTML = (list.length ? '<option value="">— завод —</option>' : '<option value="">в системе нет станций</option>')
            + og('Инженерные комплексы', ec) + og('Рефайнери — реакции', ref) + og('Станции с производством', npcF)
            + og('Цитадели и прочие структуры', cit) + og('Без производства', npcN);
        stationSel.disabled = !list.length;
    }
    if (regionSel && stationSel && systemSel) {
        fillRegions();
        regionSel.addEventListener('change', async () => {
            place = { regionName: regionSel.value };
            place.regionId = regionSel.value ? await regionIdByName(regionSel.value) : 0;
            savePlace();
            fillSystems();
            fillStations();
            refreshHave();
        });
        systemSel.addEventListener('change', () => {
            place.systemId = Number(systemSel.value) || 0;
            place.systemName = systemSel.value ? systemSel.selectedOptions[0].textContent : '';
            place.stationId = 0;
            savePlace();
            fillStations();
        });
        stationSel.addEventListener('change', () => { place.stationId = Number(stationSel.value) || 0; savePlace(); });
        fillSystems();
        fillStations();
    }
    async function refreshHave(force) {
        if (force && typeof eveForceFresh === 'function') eveForceFresh();   // мимо кэша браузера
        const loading = loadHave(force);
        render();                          // сразу показать (с пометкой «ищу на складах…»), метки — после проверки
        await loading;
        if (place.systemId && stationSel) fillStations();     // структуры со складами — в список заводов
        render();
    }

    let seq = 0;
    /* Этапы (вынесенные промежуточные ингредиенты) живут в picked с stage:true,
       но показываются не отдельно, а вкладками вверху колонки своей сборки.
       p.sel — путь выбранного этапа в колонке (пусто — вся сборка). */
    const shortName = (s) => String(s || '').replace(/ Blueprint$| Reaction Formula$/, '');
    const mainOf = (q) => picked.find((x) => !x.stage && x.id === q.parent);
    const isMain = (q) => !q.stage || !mainOf(q);
    const stagesOf = (p) => picked.filter((q) => q.stage && q.parent === p.id);
    /* готовность сборки: доля промежуточных ингредиентов, собранных (сам или выше по ветке) */
    function readiness(root, done) {
        let all = 0; let ok = 0;
        const walk = (n, path, upDone) => n.kids.forEach((k) => {
            const kp = kidPath(path, k);
            if (!k.kids.length) return;
            const d = upDone || done.has(kp);
            all++; if (d) ok++;
            walk(k, kp, d);
        });
        walk(root, '', false);
        return all ? Math.round((ok / all) * 100) : null;
    }
    /* Панель под персонажами — вкладки «Чертежи в работе» (задания, js/app.js → #prod-jobs)
       и «Чертежи» (все чертежи персонажей). Блоки не перерисовываются, а переносятся
       в панель при каждой перерисовке. Нажатие на открытую вкладку сворачивает панель.
       Состояние — evepi.prodPanel: { tab: 'jobs' | 'bps', open }. */
    const jobsEl = document.getElementById('prod-jobs');
    const bpsPane = document.createElement('div');        // сюда переезжает содержимое окна «Чертежи»
    bpsPane.className = 'bd-bps-pane';
    const panelState = () => Object.assign({ tab: 'jobs', open: true }, lsGet('evepi.prodPanel') || {});
    const jobsSlot = () => {
        const st = panelState();
        return `<div class="bd-panel bd-jobs${st.open ? ' is-open' : ''}" data-tab="${st.tab}">
            <div class="bd-jtabs" role="tablist">
                <button type="button" class="bd-jtab" data-jt="jobs" role="tab" aria-selected="${st.tab === 'jobs'}"><span>Чертежи в работе</span><small class="bd-jobs-sum">${esc(jobsSumText())}</small></button>
                <button type="button" class="bd-jtab" data-jt="bps" role="tab" aria-selected="${st.tab === 'bps'}"><span>Чертежи</span><small class="bd-bps-sum">${esc(bpsSumText())}</small></button>
                <button type="button" class="bd-jt-toggle" data-jt="toggle" aria-label="${st.open ? 'Свернуть' : 'Развернуть'}" data-tip="${st.open ? 'Свернуть' : 'Развернуть'}">${st.open ? '▴' : '▾'}</button>
            </div>
            <div class="bd-jpane" data-pane="jobs"></div><div class="bd-jpane" data-pane="bps"></div>
        </div>`;
    };
    const jobsSumText = () => (jobsEl ? [...jobsEl.querySelectorAll('.prod-summary .prod-stat')].map((x) => x.textContent.replace(/\s+/g, ' ').trim()).join(' · ') : '');
    function placeJobs() {
        const panel = host.querySelector('.bd-jobs');
        if (!panel) return;
        if (jobsEl) panel.querySelector('[data-pane="jobs"]').appendChild(jobsEl);
        panel.querySelector('[data-pane="bps"]').appendChild(bpsPane);
        panel.querySelector('.bd-jobs-sum').textContent = jobsSumText();
        // чертежи грузим сразу — для подписи «всего · оригиналов · копий»
        if (!bpsPane.dataset.loaded && prodChars().length) { bpsPane.dataset.loaded = '1'; loadBlueprints(false); }
    }
    function setPanel(next) {
        const st = Object.assign(panelState(), next);
        lsSet('evepi.prodPanel', st);
        const panel = host.querySelector('.bd-jobs');
        if (!panel) return;
        panel.classList.toggle('is-open', st.open);
        panel.dataset.tab = st.tab;
        panel.querySelectorAll('.bd-jtab').forEach((b2) => b2.setAttribute('aria-selected', String(b2.dataset.jt === st.tab)));
        const tg = panel.querySelector('.bd-jt-toggle');
        tg.textContent = st.open ? '▴' : '▾';
        tg.dataset.tip = st.open ? 'Свернуть' : 'Развернуть';
        if (st.open && st.tab === 'bps' && !bpsPane.dataset.loaded) { bpsPane.dataset.loaded = '1'; loadBlueprints(false); }
    }
    /* подпись «Чертежи»: всего, оригиналов, копий (по загруженным чертежам) */
    let bpsSum = '';
    const bpsSumText = () => bpsSum;
    function setBpsSum(rows) {
        const all = rows.reduce((a, r) => a + r.count, 0);
        const orig = rows.filter((r) => !r.copy).reduce((a, r) => a + r.count, 0);
        bpsSum = rows.length ? `Всего: ${num(all)} · оригиналов: ${num(orig)} · копий: ${num(all - orig)}` : '';
        const el = host.querySelector('.bd-bps-sum');
        if (el) el.textContent = bpsSum;
    }
    host.addEventListener('click', (e) => {
        const t = e.target.closest('[data-jt]');
        if (!t) return;
        const st = panelState();
        if (t.dataset.jt === 'toggle') setPanel({ open: !st.open });
        else if (t.dataset.jt === st.tab && st.open) setPanel({ open: false });   // повторное нажатие — свернуть
        else setPanel({ tab: t.dataset.jt, open: true });
    });
    /* сортировка по клику на заголовок столбца (таблицы во вкладках панели) */
    const sortKey = (td) => {
        if (!td) return '';
        if (td.dataset.sort != null) return Number(td.dataset.sort);
        const t = td.textContent.replace(/\s+/g, ' ').trim();
        const d = t.match(/^(\d{2})\.(\d{2})\.(\d{4})\s*(\d{2}):(\d{2})/);
        if (d) return new Date(+d[3], d[2] - 1, +d[1], +d[4], +d[5]).getTime();
        const n = t.replace(/[\s\u00a0]/g, '').replace(',', '.').match(/^-?\d+(\.\d+)?/);
        return n ? Number(n[0]) : t.toLowerCase();
    };
    host.addEventListener('click', (e) => {
        const th = e.target.closest('.bd-jpane th');
        if (!th || th.classList.contains('no-sort')) return;
        const table = th.closest('table');
        const idx = [...th.parentNode.children].indexOf(th);
        const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
        table.querySelectorAll('th').forEach((x) => { delete x.dataset.dir; });
        th.dataset.dir = dir;
        const body = table.tBodies[0];
        const rows = [...body.rows].map((r, i) => ({ r, i, k: sortKey(r.cells[idx]) }));
        rows.sort((a, b) => {
            const x = a.k; const y = b.k;
            const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ru');
            return (dir === 'asc' ? c : -c) || a.i - b.i;
        });
        rows.forEach(({ r }) => body.appendChild(r));
    });
    document.addEventListener('evepi:prodjobs', () => {
        const el = host.querySelector('.bd-jobs-sum');
        if (el) el.textContent = jobsSumText();
    });
    async function render() {
        if (jobsEl && jobsEl.parentNode) jobsEl.remove();    // переживают перерисовку
        if (bpsPane.parentNode) bpsPane.remove();
        syncChecks();
        const mains = picked.filter(isMain);
        if (!mains.length) {
            host.innerHTML = charsRow() + jobsSlot() + `<div class="bd-panel bd-empty">Отметьте галочкой чертежи в дереве слева — они появятся здесь, а ниже их сборка.</div>`;
            placeJobs();
            return;
        }
        // выбранные чертежи — вкладки: открыта одна сборка
        let cur = mains.find((p) => p.on !== false) || mains[0];
        mains.forEach((p) => { p.on = p === cur; });
        const chips = mains.map((p) => { const i = picked.indexOf(p); return `<div class="bd-chip bd-ptab${p === cur ? ' is-on' : ''}" data-bd-chip="${i}" role="tab" aria-selected="${p === cur}">
            <img src="${icon(p.id, true)}" alt="" width="24" height="24">
            <span class="bd-pick-name">${esc(shortName(p.name))}</span>
            <span class="bd-pct" data-bd-pct="${i}"></span>
            <button type="button" class="eve-char-drop" data-bd-del="${i}" aria-label="Убрать">&times;</button>
        </div>`; }).join('');
        host.innerHTML = charsRow() + jobsSlot() + `<div class="bd-panel bd-tabs-panel">
                <div class="bd-ptabs" role="tablist">${chips}</div>
                <div class="bd-title bd-tools">
                    <button type="button" class="bd-link" data-bd-open="1">раскрыть всё</button>
                    <button type="button" class="bd-link" data-bd-open="main" title="Свернуть всё, кроме главных ингредиентов сборки">только ингредиенты</button>
                    <button type="button" class="bd-link" data-bd-open="0">свернуть</button>
                    <button type="button" class="bd-link" data-bd-clear>очистить всё</button>
                    <button type="button" class="btn card-add bd-report-btn" data-bd-report="${picked.indexOf(cur)}">Отчёт</button></div>
                <div class="bd-out"><p class="bd-dim">Считаю сборку…</p></div>
            </div>`;
        placeJobs();
        const my = ++seq;
        // % готовности — на плашках всех сборок
        const mainRoots = await Promise.all(mains.map(buildRoot));
        if (my !== seq) return;
        mains.forEach((p, k) => {
            const v = readiness(mainRoots[k], new Set(p.done || []));
            const el = host.querySelector(`[data-bd-pct="${picked.indexOf(p)}"]`);
            if (el && v !== null) { el.textContent = v + '%'; el.classList.toggle('is-full', v === 100); el.dataset.tip = `Готовность сборки\nСобрано этапов: ${v}%`; }
        });
        // открытая вкладка: основная сборка и рядом все её этапы
        const list = [cur, ...stagesOf(cur)];
        const out = host.querySelector('.bd-out');
        // в колонке — вся сборка или выбранный этап
        const act = list;
        // прогоны этапа берём из основной сборки (зависят от её прогонов)
        const nodeAt = (root, path) => path.split('>').reduce((n, id) => (n && n.kids.find((k) => String(k.id) === id)) || null, root);
        const curRoot = mainRoots[mains.indexOf(cur)];
        let changed = false;
        act.forEach((q) => {
            if (!q.stage) return;
            const n = nodeAt(curRoot, q.path);
            if (n && n.runs && n.runs !== q.runs) { q.runs = n.runs; changed = true; }
        });
        if (changed) save();
        const roots = await Promise.all(act.map((q) => (q.stage ? buildRoot(q) : mainRoots[mains.indexOf(q)])));
        allocate(act.map((q, k) => ({ col: picked.indexOf(q), root: roots[k], done: new Set(q.done || []), skip: splitSet(q) })));
        const groups = await Promise.all(roots.map((r, k) => rawGroups(r, act[k], autoOf(picked.indexOf(act[k])))));
        if (my !== seq) return;                       // пока считали, выбор изменился
        { // % готовности открытой сборки — с учётом «есть на складе»
            const v = readiness(curRoot, doneOf(cur, picked.indexOf(cur)));
            const el = host.querySelector(`[data-bd-pct="${picked.indexOf(cur)}"]`);
            if (el && v !== null) { el.textContent = v + '%'; el.classList.toggle('is-full', v === 100); }
        }
        await loadPrices(groups.flatMap((g) => g.flatMap((x) => x.items.map((y) => y.id))).concat(roots.map((r) => r.id)));
        if (my !== seq) return;
        if (!cur.created) { cur.created = Date.now() - 7 * 864e5; save(); }

        /* колонка сборки: вверху этапы, затем свои вкладки «Сборка» / «Сырьё» и прогоны */
        out.innerHTML = `<div class="bd-cols">${roots.map((r, k) => {
            const main = cur;
            const p = act[k];
            const i = picked.indexOf(p);
            const v = p.view === 'raw' ? 'raw' : 'tree';
            let colCost = 0; let colCostAll = 0;
            const rawHtml = groups[k].map((g) => `<li class="bd-group"><span>${esc(g.name)}</span></li>`
                + g.items.map((x) => {
                    const own = ownOf(main, x.id);
                    const pr = priceOf(x.id);
                    if (!own) { colCost += (pr || 0) * x.qty; colCostAll += (pr || 0) * (x.qty + (x.inStages || 0)); }
                    return `<li${own ? ' class="is-own"' : ''}>${buyMark(main, x.id, x.name, x.qty + (x.inStages || 0))}${ownMark(main, x.id)}<img src="${icon(x.id)}" alt="" width="20" height="20" loading="lazy"><span class="bd-name">${esc(x.name)}</span><span class="bd-qty">${x.qty ? num(x.qty) : '—'}</span>${x.inStages ? `<span class="bd-in-stages" data-tip="Ещё нужно в вынесенных этапах
Всего на сборку: ${num(x.qty + x.inStages)}">+${num(x.inStages)}</span>` : ''}${haveHtml(x.id, x.qty + (x.inStages || 0))}<span class="bd-cost" data-tip="${own ? `Своё — в оценку не входит\nпо рынку было бы ${pr ? iskShort(pr * x.qty) + ' ISK' : '—'}` : pr ? `${hub().name}, мин. продажа\n${isk(pr)} ISK × ${num(x.qty)}` : 'Цены нет'}">${own ? 'своё' : pr && x.qty ? iskShort(pr * x.qty) : ''}</span></li>`;
                }).join('')).join('');
            return `<div class="bd-col" data-bd-col="${i}" data-view="${v}">
                <div class="bd-col-head">
                    <button type="button" class="bd-tab" data-bd-view="tree" aria-selected="${v === 'tree'}">Сборка</button>
                    <button type="button" class="bd-tab" data-bd-view="raw" aria-selected="${v === 'raw'}">Сырьё</button>
                    ${p.stage ? `<span class="bd-runs" data-tip="Прогоны этапа считаются от основной сборки">прогонов <b>${num(p.runs || 1)}</b></span>`
                        : `<label class="bd-runs">прогонов <input type="number" min="1" step="1" value="${p.runs || 1}" data-bd-runs="${i}" class="ct-input"></label>`}
                </div>
                ${p.stage ? `<div class="bd-stage-line"><span class="bd-stage-txt"><small>этап ${k} · ${esc(shortName(main.name))}</small><b>${esc(p.name)}</b></span>
                    <button type="button" class="bd-mark bd-mark-btn bd-finish" data-bd-finish="${i}" data-tip="Вернуть в сборку
Убрать этап — он снова собирается в основной сборке">↩</button></div>` : ''}
                ${readyLine(r, p === main ? colCostAll : colCost)}
                ${bpLine(p.id)}
                <div class="bd-pane bd-pane-tree"><ul class="bd-tree bd-root">${nodeHtml(r, 0, '', doneOf(p, i), i)}</ul></div>
                <div class="bd-pane bd-pane-raw">
                    <div class="bd-row bd-col-title"><img src="${icon(r.id)}" alt="" width="24" height="24"><span class="bd-name">${esc(r.name)}</span><span class="bd-qty">× ${num(r.qty)}</span></div>
                    <ul class="bd-raw bd-raw-col">${rawHtml}</ul>
                    <div class="bd-cost-total">Оценка сырья: <b>${iskShort(colCost)} ISK</b>${colCostAll > colCost ? ` <span data-tip="Вместе с вынесенными этапами">· со всеми этапами ${iskShort(colCostAll)} ISK</span>` : ''}<small>${esc(hub().name)}, мин. цена продажи</small></div>
                </div>
            </div>`;
        }).join('')}</div>
            <p class="bd-dim bd-note">Количества без учёта эффективности чертежей (ME) и бонусов структур.${have ? ` «Есть» — на складах отмеченных персонажей в регионе ${esc(place.regionName || '')}.` : ''}</p>`;
    }

    /* ---------- галочки в дереве слева ---------- */
    function syncChecks() {
        document.querySelectorAll('#prod-tree-list .prod-ti[data-tid], #prod-offmarket .prod-ti[data-tid]').forEach((ti) => {
            let cb = ti.querySelector('.prod-ti-check');
            if (!cb) {
                cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.className = 'eve-char-check prod-ti-check';
                cb.tabIndex = -1;
                ti.appendChild(cb);
            }
            const on = isPicked(Number(ti.dataset.tid));
            if (cb.checked !== on) cb.checked = on;
            ti.classList.toggle('is-picked', on);
        });
    }
    let st = 0;
    new MutationObserver(() => { clearTimeout(st); st = setTimeout(syncChecks, 50); }).observe(treeList, { childList: true, subtree: true });

    /* переключение чертежа (вызывает клик по строке дерева в app.js) */
    window.prodBuildToggle = function (id, name) {
        const i = picked.findIndex((p) => p.id === id && !p.stage);
        const added = i < 0;
        if (i >= 0) picked.splice(i, 1); else { picked.forEach((x) => { if (!x.stage) x.on = false; }); picked.push({ id, name: name || `#${id}`, runs: 1, on: true, created: Date.now() }); }
        save();
        // добавили чертёж — заново проверяем склады персонажей (свежие данные, без 10‑минутного кэша)
        if (added && place.regionId && prodChars().length) refreshHave(true);
        else render();
    };

    host.addEventListener('change', (e) => {
        const r = e.target.closest('[data-bd-runs]');
        if (!r) return;
        const p = picked[Number(r.dataset.bdRuns)];
        if (!p) return;
        p.runs = Math.max(1, Math.round(Number(r.value) || 1));
        save();
        render();
    });
    host.addEventListener('click', (e) => {
        // вкладка в колонке: переключаем без пересчёта (раскрытые ветки сохраняются)
        const tab = e.target.closest('[data-bd-view]');
        if (tab) {
            const col = tab.closest('[data-bd-col]');
            const p = col && picked[Number(col.dataset.bdCol)];
            if (!p) return;
            p.view = tab.dataset.bdView;
            save();
            col.dataset.view = p.view;
            col.querySelectorAll('[data-bd-view]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
            return;
        }
        const own = e.target.closest('[data-bd-own]');
        if (own) {
            const m = picked[Number(own.dataset.bdOwn)];
            const id = Number(own.dataset.type);
            if (m) { const set = new Set(m.own || []); if (set.has(id)) set.delete(id); else set.add(id); m.own = [...set]; save(); render(); }
            return;
        }
        const buy = e.target.closest('[data-bd-buy]');
        if (buy) { openBuys(picked[Number(buy.dataset.bdBuy)], Number(buy.dataset.type), buy.dataset.name, Number(buy.dataset.need)); return; }
        const rep = e.target.closest('[data-bd-report]');
        if (rep) { openReport(picked[Number(rep.dataset.bdReport)]); return; }
        const ab = e.target.closest('[data-bd-addbp]');
        if (ab) {
            e.preventDefault();
            const id = Number(ab.dataset.bdAddbp);
            picked.forEach((x) => { if (!x.stage) x.on = false; });
            const ex = picked.find((x) => !x.stage && x.id === id);
            if (ex) ex.on = true;
            else picked.push({ id, name: ab.dataset.name, runs: 1, on: true, created: Date.now() });
            save();
            if (!ex && place.regionId && prodChars().length) refreshHave(true); else render();
            return;
        }
        const sp = e.target.closest('[data-bd-split]');
        if (sp) {
            e.preventDefault();
            let par = picked[Number(sp.dataset.bdSplit)];
            if (!par) return;
            let path = sp.dataset.path;
            if (par.stage && mainOf(par)) { path = par.path + '>' + path; par = mainOf(par); }
            const ex = picked.find((q) => q.stage && q.parent === par.id && q.path === path);
            if (ex) {
                const col = host.querySelector(`.bd-col[data-bd-col="${picked.indexOf(ex)}"]`);
                if (col) {
                    col.classList.remove('is-flash'); void col.offsetWidth; col.classList.add('is-flash');
                    col.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
                }
                return;
            }
            par.sel = path;
            if (ex) ex.on = true;
            else picked.push({ id: Number(sp.dataset.bp), name: sp.dataset.name, runs: Number(sp.dataset.runs) || 1, on: true, stage: true, parent: par.id, parentName: shortName(par.name), path });
            save();
            if (!ex && place.regionId && prodChars().length) refreshHave(true); else render();
            return;
        }
        // ↩ — просто убрать этап (собранным он отмечается только ✓ при наличии)
        const fin = e.target.closest('[data-bd-finish]');
        if (fin) {
            const q = picked[Number(fin.dataset.bdFinish)];
            if (!q) return;
            const par = mainOf(q);
            if (par) par.sel = '';
            picked.splice(picked.indexOf(q), 1);
            save(); render();
            return;
        }
        const st = e.target.closest('[data-bd-done]');
        if (st) {
            e.preventDefault();                 // кнопка в summary — не сворачивать ветку
            const p = picked[Number(st.dataset.bdDone)];
            if (p) {
                const set = new Set(p.done || []);
                if (set.has(st.dataset.path)) set.delete(st.dataset.path); else set.add(st.dataset.path);
                p.done = [...set];
                save(); render();
            }
            return;
        }
        if (e.target.closest('[data-bd-all]')) { picked.forEach((p) => { p.on = true; }); save(); render(); return; }
        const chip = e.target.closest('[data-bd-chip]');
        if (chip && !e.target.closest('[data-bd-del]')) {
            const p = picked[Number(chip.dataset.bdChip)];
            if (p) { picked.forEach((x) => { if (!x.stage) x.on = x === p; }); save(); render(); }
            return;
        }
        const del = e.target.closest('[data-bd-del]');
        if (del) {
            const q = picked[Number(del.dataset.bdDel)];
            if (q) picked = picked.filter((x) => x !== q && !(!q.stage && x.stage && x.parent === q.id));
            save(); render(); return;
        }
        const stg = e.target.closest('[data-bd-stage]');
        if (stg) {
            const m = picked[Number(stg.dataset.bdStage)];
            if (m) { m.sel = stg.dataset.path; save(); render(); }
            return;
        }
        if (e.target.closest('[data-bd-clear]')) { picked = []; save(); render(); return; }
        const op = e.target.closest('[data-bd-open]');
        if (op) foldDirty = true;
        // «только ингредиенты»: всё свёрнуто, у продукта видны его прямые материалы
        if (op) host.querySelectorAll('.bd-out details').forEach((d) => {
            d.open = op.dataset.bdOpen === '1' || (op.dataset.bdOpen === 'main' && !!d.parentElement.parentElement.classList.contains('bd-root'));
        });
    });

    /* запоминаем, какие ветки свёрнуты, — чтобы при переключении чертежей не слетало */
    let foldTimer = 0;
    let foldDirty = false;
    host.addEventListener('toggle', (e) => {
        const d = e.target;
        if (!d.dataset || d.dataset.fold == null) return;
        const q = picked[Number(d.dataset.foldCol)];
        if (!q) return;
        q.fold = q.fold || {};
        if (q.fold[d.dataset.fold] === d.open && !foldDirty) return;
        q.fold[d.dataset.fold] = d.open;
        clearTimeout(foldTimer);
        foldTimer = setTimeout(() => { foldDirty = false; save(); }, 300);
    }, true);

    /* ---------- окно «Чертежи»: все чертежи отмеченных персонажей ----------
       ESI /characters/{id}/blueprints/ (право esi-characters.read_blueprints.v1):
       оригинал/копия, прогоны копии, ME/TE, количество. «+» — в выбранные. */
    const BP_SCOPE = 'esi-characters.read_blueprints.v1';
    /* значки ME/TE: лист материала с шестерёнкой и часы — в духе окна чертежа EVE */
    const ICON_ME = '<svg class="bd-ico" viewBox="0 0 16 16" width="16" height="16" aria-label="ME"><path d="M2 4.5 8 1.5l6 3-6 3z" fill="currentColor" opacity=".9"/><path d="M2 7.5l6 3 6-3M2 10.5l6 3 6-3" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
    const ICON_TE = '<svg class="bd-ico" viewBox="0 0 16 16" width="16" height="16" aria-label="TE"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.2V8l2.6 1.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    const GRANT_SCOPES = BP_SCOPE + ' esi-skills.read_skillqueue.v1 esi-skills.read_skills.v1 esi-location.read_location.v1 esi-location.read_ship_type.v1';
    const bpMod = document.getElementById('prod-bps-src');
    const bpBody = document.getElementById('prod-bps-body');
    const bpFind = document.getElementById('prod-bps-search');
    const bpCache = new Map();          // персонаж → { at, list | error }
    let bpRows = [];
    let bpNote = '';
    const hasBpScope = (c) => {
        const sc = c && c.scopes;
        if (!Array.isArray(sc) && typeof sc !== 'string') return true;
        return (Array.isArray(sc) ? sc : sc.split(/\s+/)).includes(BP_SCOPE);
    };
    async function charBlueprints(c, force) {
        const id = Number(c.characterId);
        const old = bpCache.get(id);
        if (!force && old && Date.now() - old.at < 10 * 60000) return old;
        let rec;
        if (!hasBpScope(c)) rec = { at: Date.now(), error: 'scope' };
        else {
            try {
                const list = [];
                for (let page = 1; page <= 20; page++) {
                    // eslint-disable-next-line no-await-in-loop
                    const part = await eveFetchJson(`${ESI}/characters/${id}/blueprints/?datasource=tranquility&page=${page}`, {}, id);
                    list.push(...part);
                    if (part.length < 1000) break;
                }
                rec = { at: Date.now(), list };
            } catch (e) {
                rec = { at: Date.now(), error: /403|scope|forbidden/i.test(String(e && e.message)) ? 'scope' : String(e && e.message || e) };
            }
        }
        bpCache.set(id, rec);
        return rec;
    }
    /* система, где лежит чертёж: чертёж в контейнере/корабле — поднимаемся по активам
       персонажа до станции/структуры, по ней узнаём систему */
    const sysNames = new Map();
    async function sysName(id) {
        if (!id) return '';
        if (!sysNames.has(id)) sysNames.set(id, esiGet(`/universe/systems/${id}/`).then((x) => (x && x.name) || `#${id}`));
        return sysNames.get(id);
    }
    async function bpSystems(chars, rows) {
        const byChar = new Map();
        await Promise.all(chars.map(async (c) => {
            let items = [];
            try { items = await charAssets(c, false); } catch (e) { items = []; }
            byChar.set(Number(c.characterId), new Map(items.map((it) => [it.item_id, it])));
        }));
        await Promise.all(rows.map(async (r) => {
            const byId = byChar.get(r.charId) || new Map();
            let loc = r.loc; let type = '';
            for (let k = 0; k < 10 && byId.has(loc); k++) { const it = byId.get(loc); loc = it.location_id; type = it.location_type; }
            const sys = await systemOfLocation(loc, type, r.charId).catch(() => 0);
            r.system = await sysName(sys);
        }));
    }
    async function loadBlueprints(force) {
        const chars = prodChars();
        if (!chars.length) { bpBody.innerHTML = '<p class="bd-dim">Отметьте персонажей в списке «Персонажи».</p>'; return; }
        bpBody.innerHTML = '<p class="bd-dim">Загружаю чертежи…</p>';
        const recs = await Promise.all(chars.map((c) => charBlueprints(c, force)));
        const noScope = chars.filter((c, k) => recs[k].error === 'scope');
        const errs = chars.map((c, k) => (recs[k].error && recs[k].error !== 'scope' ? `${c.characterName}: ${recs[k].error}` : '')).filter(Boolean);
        // одинаковые чертежи персонажа (тип, ME, TE, оригинал/копия, прогоны) — одной строкой
        const map = new Map();
        chars.forEach((c, k) => (recs[k].list || []).forEach((b) => {
            const copy = b.quantity === -2;
            const key = [c.characterId, b.type_id, b.material_efficiency, b.time_efficiency, copy, copy ? b.runs : 0, b.location_id].join('|');
            const r = map.get(key);
            if (r) r.count += b.quantity > 0 ? b.quantity : 1;
            else map.set(key, { charId: Number(c.characterId), char: c.characterName, typeId: b.type_id, me: b.material_efficiency, te: b.time_efficiency, copy, runs: b.runs, count: b.quantity > 0 ? b.quantity : 1, loc: b.location_id });
        }));
        bpRows = [...map.values()];
        await bpSystems(chars, bpRows);
        const ids = [...new Set(bpRows.map((r) => r.typeId))];
        for (let i = 0; i < ids.length; i += 10) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.all(ids.slice(i, i + 10).map(typeOf));
        }
        const names = new Map(await Promise.all(ids.map(async (id) => [id, nameOf(await typeOf(id), id)])));
        bpRows.forEach((r) => { r.name = names.get(r.typeId); });
        bpRows.sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.char.localeCompare(b.char, 'ru') || b.me - a.me);
        setBpsSum(bpRows);
        bpNote = (noScope.length ? `<div class="bd-bps-note">Нет доступа к чертежам: ${noScope.map((c) => esc(c.characterName)).join(', ')}
            <button type="button" class="btn card-add" data-bps-grant>Дать доступ к чертежам</button>
            <span class="bd-dim">Откроется вход EVE — выберите там этого персонажа.</span></div>` : '')
            + (errs.length ? `<div class="bd-bps-note bd-bps-err">Ошибка: ${esc(errs.join('; '))}</div>` : '');
        drawBlueprints();
    }
    function drawBlueprints() {
        const q = (bpFind.value || '').trim().toLowerCase();
        const rows = q ? bpRows.filter((r) => r.name.toLowerCase().includes(q) || r.char.toLowerCase().includes(q) || (r.system || '').toLowerCase().includes(q)) : bpRows;
        const pct = (v, max) => `<span class="bd-bps-bar" style="--p:${Math.max(0, Math.min(1, v / max))}"></span>${v}`;
        bpBody.innerHTML = bpNote + (rows.length ? `<table class="bd-bps-table">
            <thead><tr><th></th><th>Чертёж</th><th>Персонаж</th><th>Тип</th><th>Система</th><th data-tip="Эффективность по материалам (ME)">${ICON_ME}</th><th data-tip="Эффективность по времени (TE)">${ICON_TE}</th><th>Шт.</th><th class="no-sort"></th></tr></thead>
            <tbody>${rows.map((r) => `<tr${isPicked(r.typeId) ? ' class="is-picked"' : ''}>
                <td><img src="https://images.evetech.net/types/${r.typeId}/${r.copy ? 'bpc' : 'bp'}?size=32" alt="" width="24" height="24" data-fallback="${r.typeId}"></td>
                <td class="bd-bps-name">${esc(r.name)}</td>
                <td class="bd-bps-char"><img src="https://images.evetech.net/characters/${r.charId}/portrait?size=32" alt="" width="18" height="18">${esc(r.char)}</td>
                <td data-sort="${r.copy ? r.runs : 1e9}">${r.copy ? `<span class="bd-bps-copy">копия · ${num(r.runs)} прог.</span>` : '<span class="bd-bps-orig">оригинал</span>'}</td>
                <td class="bd-bps-sys">${esc(r.system || '—')}</td>
                <td class="bd-bps-num" data-sort="${r.me}">${pct(r.me, 10)}</td>
                <td class="bd-bps-num" data-sort="${r.te}">${pct(r.te, 20)}</td>
                <td class="bd-bps-num" data-sort="${r.count}">${num(r.count)}</td>
                <td><button type="button" class="bd-link" data-bps-add="${r.typeId}" data-name="${esc(r.name)}">${isPicked(r.typeId) ? 'убрать' : 'в сборку'}</button></td>
            </tr>`).join('')}</tbody></table>`
            : `<p class="bd-dim">${bpRows.length ? 'Ничего не найдено' : 'Чертежей нет'}</p>`);
    }
    if (bpMod) {
        const tools = bpMod.querySelector('.bd-bps-tools');
        bpsPane.appendChild(tools);
        bpsPane.appendChild(bpBody);
        bpMod.remove();
        bpFind.addEventListener('input', drawBlueprints);
        bpBody.addEventListener('error', (e) => {
            const img = e.target;
            if (!img.dataset || !img.dataset.fallback || img.dataset.tried) return;
            img.dataset.tried = '1';
            img.src = `https://images.evetech.net/types/${img.dataset.fallback}/icon?size=32`;
        }, true);
        tools.querySelector('[data-bps-refresh]').addEventListener('click', () => loadBlueprints(true));
        bpBody.addEventListener('click', (e) => {
            if (e.target.closest('[data-bps-grant]') && typeof eveLogin === 'function') {
                try { sessionStorage.setItem('evepi.returnTab', 'production'); } catch (err) { /* */ }
                eveLogin(GRANT_SCOPES);
                return;
            }
            const add = e.target.closest('[data-bps-add]');
            if (add) { window.prodBuildToggle(Number(add.dataset.bpsAdd), add.dataset.name); drawBlueprints(); }
        });
    }

    /* список чертежей слева сворачивается влево — больше места под сборку */
    const treeBox = document.getElementById('prod-tree');
    const treeTgl = document.getElementById('prod-tree-toggle');
    if (treeBox && treeTgl) {
        const setTree = (hide) => {
            treeBox.classList.toggle('is-collapsed', hide);
            treeTgl.textContent = hide ? '›' : '‹';
            treeTgl.setAttribute('aria-expanded', String(!hide));
            treeTgl.dataset.tip = hide ? 'Показать список чертежей' : 'Скрыть список чертежей';
        };
        setTree(lsGet('evepi.prodTreeHidden') === true);
        treeTgl.addEventListener('click', () => {
            const hide = !treeBox.classList.contains('is-collapsed');
            setTree(hide);
            lsSet('evepi.prodTreeHidden', hide);
        });
    }

    /* ================= Стоимость, покупки, отчёт =================
       Цена — минимальная цена продажи в Jita (ESI orders The Forge, система
       30000142), запас — средняя цена ESI. Кэш на час (evepi.jitaSell).
       Покупки — история кошелька отмеченных персонажей (ESI
       wallet/transactions, ~месяц): что отмечено «в сборку» — хранится
       у основной сборки: picked[i].buys[typeId] = [{ tid, char, qty, price, date, sys }]. */
    const PRICE_KEY = 'evepi.hubSell';
    const PRICE_TTL = 3600e3;
    const HUBS = typeof PI_PRICE_HUBS !== 'undefined' ? PI_PRICE_HUBS
        : [{ name: 'Jita', regionId: 10000002, systemId: 30000142 }];
    const HUB_KEY = 'eve-pi-hub';                     // общий с «Цепочками производства»
    let hubName = '';
    try { hubName = localStorage.getItem(HUB_KEY) || ''; } catch (e) { hubName = ''; }
    const hub = () => HUBS.find((h) => h.name === hubName) || HUBS.find((h) => h.name === 'Jita') || HUBS[0];
    let priceAll = lsGet(PRICE_KEY) || {};            // хаб → typeId → { p, at }
    const hubCache = () => (priceAll[hub().name] = priceAll[hub().name] || {});
    let priceCache = hubCache();
    let avgPrices = null;
    const isk = (v) => Number(v || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    const iskShort = (v) => (typeof eveIskShort === 'function' ? eveIskShort(v) : num(v));
    const priceOf = (id) => { const c = hubCache()[id]; return c ? c.p : null; };
    function avgPriceMap() {
        if (!avgPrices) avgPrices = esiGet('/markets/prices/').then((a) => new Map((a || []).map((x) => [x.type_id, x.average_price || x.adjusted_price || 0])));
        return avgPrices;
    }
    async function hubSell(id, h, cache) {
        const list = await esiGet(`/markets/${h.regionId}/orders/?order_type=sell&type_id=${id}`);
        let pr = null;
        (list || []).forEach((o) => { if (o.system_id === h.systemId && (pr === null || o.price < pr)) pr = o.price; });
        if (pr === null) pr = (await avgPriceMap()).get(id) || 0;
        cache[id] = { p: pr, at: Date.now() };
    }
    async function loadPrices(ids) {
        const h = hub();
        const cache = hubCache();
        const need = [...new Set(ids)].filter((id) => id && !(cache[id] && Date.now() - cache[id].at < PRICE_TTL));
        if (!need.length) return;
        for (let i = 0; i < need.length; i += 8) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.all(need.slice(i, i + 8).map((id) => hubSell(id, h, cache).catch(() => {})));
        }
        lsSet(PRICE_KEY, priceAll);
    }
    /* выбор торгового хаба слева от места сборки */
    const hubSel = document.getElementById('bd-hub');
    if (hubSel) {
        hubSel.innerHTML = HUBS.map((h) => `<option${h.name === hub().name ? ' selected' : ''}>${esc(h.name)}</option>`).join('');
        hubSel.addEventListener('change', () => {
            hubName = hubSel.value;
            try { localStorage.setItem(HUB_KEY, hubName); } catch (e) { /* */ }
            render();
        });
    }

    /* вверху колонки: цена готового изделия против оценки сырья */
    function readyLine(r, raw) {
        const pr = priceOf(r.id);
        if (!pr && !raw) return '';
        const ready = (pr || 0) * r.qty;
        const diff = ready - raw;
        return `<div class="bd-ready">
            <div class="bd-ready-l">
                <span data-tip="${esc(hub().name)}, мин. цена продажи\n${pr ? isk(pr) + ' ISK × ' + num(r.qty) : 'Цены нет'}">Готовым: <b>${pr ? iskShort(ready) + ' ISK' : '—'}</b></span>
                <span data-tip="Оценка сырья по ${esc(hub().name)}">Сырьё: <b>${iskShort(raw)} ISK</b></span>
            </div>
            ${pr && raw ? `<span class="bd-ready-r ${diff >= 0 ? 'bd-good' : 'bd-bad'}" data-tip="Готовым минус сырьё, без стоимости запуска работ">${diff >= 0 ? 'экономия ' + iskShort(diff) : 'дороже на ' + iskShort(-diff)}</span>` : ''}
        </div>`;
    }
    /* «своё» — добываю/делаю сам (планетарка и т.п.): в оценку не входит.
       Хранится у основной сборки: picked[i].own = [typeId…] */
    const ownOf = (main, id) => !!(main && main.own && main.own.includes(id));
    function ownMark(main, id) {
        const on = ownOf(main, id);
        return `<button type="button" class="bd-mark bd-mark-btn bd-mark-own${on ? ' on' : ''}" data-bd-own="${picked.indexOf(main)}" data-type="${id}" data-tip="${on ? 'Своё — добываю / делаю сам\nНе входит в оценку. Нажмите, чтобы снять' : 'Своё?\nДобываю / делаю сам — не считать в оценке'}">⛏</button>`;
    }
    const boughtOf = (main, id) => ((main && main.buys && main.buys[id]) || []).reduce((s2, b) => s2 + b.qty, 0);
    function buyMark(main, id, name, need) {
        const got = boughtOf(main, id);
        const st = got >= need && need > 0 ? ' on' : got ? ' part' : '';
        const tip = got ? `Куплено: ${num(got)} из ${num(need)}\nНажмите — выбрать покупки` : 'Куплено?\nНажмите — найти покупки в кошельке';
        return `<button type="button" class="bd-mark bd-mark-btn bd-mark-buy${st}" data-bd-buy="${picked.indexOf(main)}" data-type="${id}" data-name="${esc(name)}" data-need="${need}" data-tip="${esc(tip)}">¤</button>`;
    }

    /* история покупок персонажа (кэш 5 минут) */
    const txCache = new Map();
    async function charBuys(c) {
        const id = Number(c.characterId);
        const old = txCache.get(id);
        if (old && Date.now() - old.at < 5 * 60000) return old.list;
        const list = (await eveFetchJson(`${ESI}/characters/${id}/wallet/transactions/?datasource=tranquility`, {}, id)) || [];
        const rec = { at: Date.now(), list: list.filter((t) => t.is_buy).map((t) => ({ ...t, char: c.characterName, charId: id })) };
        txCache.set(id, rec);
        return rec.list;
    }

    /* общее окно (покупки и отчёт) */
    let dlg = null;
    function dialog(title, html) {
        if (!dlg) {
            dlg = document.createElement('div');
            dlg.className = 'ct-modal';
            dlg.setAttribute('role', 'dialog');
            dlg.setAttribute('aria-modal', 'true');
            dlg.innerHTML = '<div class="ct-modal-box bd-dlg-box"><h3 class="ct-modal-title"></h3><div class="bd-dlg-body"></div><button type="button" class="ct-modal-close" aria-label="Закрыть">×</button></div>';
            document.body.appendChild(dlg);
            dlg.querySelector('.ct-modal-close').addEventListener('click', () => { dlg.hidden = true; });
            dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.hidden = true; });
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dlg && !dlg.hidden) dlg.hidden = true; });
        }
        dlg.querySelector('.ct-modal-title').textContent = title;
        dlg.querySelector('.bd-dlg-body').innerHTML = html;
        dlg.hidden = false;
        return dlg.querySelector('.bd-dlg-body');
    }
    const dateRu = (d) => new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

    /* «Куплено»: покупки этого товара у отмеченных персонажей — галочками */
    async function openBuys(main, typeId, name, need) {
        if (!main) return;
        const body = dialog(`Покупки: ${name}`, '<p class="bd-dim">Смотрю историю кошелька…</p>');
        const chars = prodChars();
        const fails = [];
        const all = [];
        await Promise.all(chars.map(async (c) => {
            try { all.push(...(await charBuys(c)).filter((t) => t.type_id === typeId)); } catch (e) { fails.push(c.characterName); }
        }));
        all.sort((a, b) => new Date(b.date) - new Date(a.date));
        await Promise.all(all.map(async (t) => { t.sys = await sysName(await systemOfLocation(t.location_id, '', t.charId).catch(() => 0)); }));
        const saved = (main.buys && main.buys[typeId]) || [];
        const savedIds = new Set(saved.filter((b) => b.tid).map((b) => b.tid));
        // в какой другой сборке уже учтена покупка
        const usedIn = new Map();
        picked.forEach((q) => { if (q !== main && q.buys && q.buys[typeId]) q.buys[typeId].forEach((b) => { if (b.tid) usedIn.set(b.tid, shortName(q.name)); }); });
        const fresh = !main.buys || !main.buys[typeId];
        const rows = all.map((t) => {
            const on = savedIds.has(t.transaction_id) || (fresh && !usedIn.has(t.transaction_id) && new Date(t.date).getTime() >= (main.created || 0));
            return `<tr><td><input type="checkbox" class="eve-char-check" data-tx="${t.transaction_id}"${on ? ' checked' : ''}></td>
                <td>${dateRu(t.date)}</td><td>${esc(t.char)}</td><td class="bd-bps-num">${num(t.quantity)}</td>
                <td class="bd-bps-num">${isk(t.unit_price)}</td><td class="bd-bps-num">${iskShort(t.unit_price * t.quantity)}</td>
                <td class="bd-bps-sys">${esc(t.sys || '—')}</td><td class="bd-dim">${usedIn.has(t.transaction_id) ? 'в сборке ' + esc(usedIn.get(t.transaction_id)) : ''}</td></tr>`;
        }).join('');
        const manual = saved.filter((b) => !b.tid);
        body.innerHTML = `<p class="bd-buy-need">Нужно на сборку: <b>${num(need)}</b> · цена ${esc(hub().name)} ${priceOf(typeId) ? isk(priceOf(typeId)) + ' ISK' : '—'}
                · сборка начата ${dateRu(main.created || Date.now())}</p>
            ${fails.length ? `<div class="bd-bps-note bd-bps-err">Нет доступа к кошельку: ${esc(fails.join(', '))}</div>` : ''}
            ${all.length ? `<table class="bd-bps-table"><thead><tr><th></th><th>Когда</th><th>Персонаж</th><th>Шт.</th><th>Цена</th><th>Сумма</th><th>Система</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
                : '<p class="bd-dim">Покупок этого товара за последний месяц не найдено (кошелёк обновляется с задержкой до часа).</p>'}
            <h4 class="bd-dlg-h">Вручную (контракт, обмен…)</h4>
            <div class="bd-manual">${manual.map((b, n) => `<div class="bd-manual-row"><span>${esc(b.char || 'вручную')}</span><span>${num(b.qty)} × ${isk(b.price)} ISK</span><button type="button" class="eve-char-drop" data-man-del="${n}" aria-label="Убрать">&times;</button></div>`).join('')}
                <div class="bd-manual-add"><input type="number" min="1" class="ct-input" placeholder="Шт." data-man-qty><input type="number" min="0" step="0.01" class="ct-input" placeholder="Цена за шт." data-man-price value="${priceOf(typeId) || ''}"><button type="button" class="bd-link" data-man-add>добавить</button></div></div>
            <div class="bd-dlg-foot"><span class="bd-dim" data-sum></span><button type="button" class="btn card-add" data-buys-save>Сохранить</button></div>`;
        let man = manual.slice();
        const sum = () => {
            const ch = [...body.querySelectorAll('[data-tx]:checked')].map((cb) => all.find((t) => String(t.transaction_id) === cb.dataset.tx));
            const q = ch.reduce((a, t) => a + t.quantity, 0) + man.reduce((a, b) => a + b.qty, 0);
            const v = ch.reduce((a, t) => a + t.quantity * t.unit_price, 0) + man.reduce((a, b) => a + b.qty * b.price, 0);
            body.querySelector('[data-sum]').textContent = `Отмечено: ${num(q)} из ${num(need)} · ${iskShort(v)} ISK`;
            return ch;
        };
        sum();
        body.onchange = sum;
        body.onclick = (e) => {
            if (e.target.closest('[data-man-add]')) {
                const q = Number(body.querySelector('[data-man-qty]').value);
                const pr = Number(body.querySelector('[data-man-price]').value);
                if (q > 0 && pr >= 0) { man.push({ qty: q, price: pr, char: 'вручную', date: new Date().toISOString() }); openManualRedraw(); }
                return;
            }
            const d = e.target.closest('[data-man-del]');
            if (d) { man.splice(Number(d.dataset.manDel), 1); openManualRedraw(); return; }
            if (e.target.closest('[data-buys-save]')) {
                const ch = sum();
                main.buys = main.buys || {};
                main.buys[typeId] = ch.map((t) => ({ tid: t.transaction_id, char: t.char, qty: t.quantity, price: t.unit_price, date: t.date, sys: t.sys }))
                    .concat(man);
                if (!main.buys[typeId].length) delete main.buys[typeId];
                save(); dlg.hidden = true; render();
            }
        };
        function openManualRedraw() {
            body.querySelector('.bd-manual').querySelectorAll('.bd-manual-row').forEach((r) => r.remove());
            body.querySelector('.bd-manual-add').insertAdjacentHTML('beforebegin', man.map((b, n) => `<div class="bd-manual-row"><span>${esc(b.char || 'вручную')}</span><span>${num(b.qty)} × ${isk(b.price)} ISK</span><button type="button" class="eve-char-drop" data-man-del="${n}" aria-label="Убрать">&times;</button></div>`).join(''));
            sum();
        }
    }

    /* Отчёт по сборке: оценка, покупки, из запасов (по рынку), работы, итог */
    async function openReport(main) {
        if (!main) return;
        const body = dialog(`Отчёт: ${shortName(main.name)}`, '<p class="bd-dim">Считаю…</p>');
        const root = await buildRoot(main);
        const need = leaves(root, new Map(), null, '', null);         // всё сырьё полной сборки
        await loadPrices([...need.keys()].concat(Object.keys(main.buys || {}).map(Number)));
        const bpIds = new Set();
        const walk = (n) => { if (n.bpId) bpIds.add(n.bpId); n.kids.forEach(walk); };
        walk(root);
        // работы на производство: начаты после старта сборки, по чертежам из дерева
        const jobs = [];
        const fails = [];
        await Promise.all(prodChars().map(async (c) => {
            try {
                const list = await eveFetchJson(`${ESI}/characters/${Number(c.characterId)}/industry/jobs/?datasource=tranquility&include_completed=true`, {}, Number(c.characterId));
                (list || []).forEach((j) => {
                    if (bpIds.has(j.blueprint_type_id) && new Date(j.start_date).getTime() >= (main.created || 0)) jobs.push({ ...j, char: c.characterName });
                });
            } catch (e) { fails.push(c.characterName); }
        }));
        const jobNames = new Map(await Promise.all([...new Set(jobs.map((j) => j.blueprint_type_id))].map(async (id) => [id, nameOf(await typeOf(id), id)])));
        const nm = new Map(await Promise.all([...new Set([...need.keys(), ...Object.keys(main.buys || {}).map(Number)])].map(async (id) => [id, nameOf(await typeOf(id), id)])));

        let est = 0; let buyV = 0; let stockV = 0; let ownV = 0;
        const rows = [...new Set([...need.keys(), ...Object.keys(main.buys || {}).map(Number)])].map((id) => {
            const q = need.get(id) ? need.get(id).qty : 0;
            const pr = priceOf(id) || 0;
            const b = (main.buys && main.buys[id]) || [];
            const bq = b.reduce((a, x) => a + x.qty, 0);
            const bv = b.reduce((a, x) => a + x.qty * x.price, 0);
            const rest = Math.max(0, q - bq);
            const own = ownOf(main, id);
            if (own) ownV += rest * pr;
            else { est += q * pr; stockV += rest * pr; }
            buyV += bv;
            const who = [...new Set(b.map((x) => x.char))].join(', ');
            return { id, name: nm.get(id), q, pr, bq, bv, rest, who, own };
        }).sort((a, b) => (b.bv + b.rest * b.pr) - (a.bv + a.rest * a.pr));
        const jobV = jobs.reduce((a, j) => a + (j.cost || 0), 0);
        const total = buyV + stockV + jobV;
        await loadPrices([root.id]);
        const ready = (priceOf(root.id) || 0) * root.qty;
        body.innerHTML = `<div class="bd-rep-sum">
                <div><small>Продукт</small><b>${esc(root.name)} × ${num(root.qty)}</b></div>
                <div><small>Купить готовым · ${esc(hub().name)}</small><b>${ready ? iskShort(ready) + ' ISK' : '—'}</b>${ready ? `<span class="${total <= ready ? 'bd-good' : 'bd-bad'}">${total <= ready ? 'сборка дешевле на ' + iskShort(ready - total) : 'сборка дороже на ' + iskShort(total - ready)}</span>` : ''}</div>
                <div><small>Оценка сырья</small><b>${iskShort(est)} ISK</b></div>
                <div><small>Куплено</small><b>${iskShort(buyV)} ISK</b></div>
                <div><small>Из запасов (по рынку)</small><b>${iskShort(stockV)} ISK</b></div>
                ${ownV ? `<div><small>Своё (не в счёт)</small><b class="bd-good">${iskShort(ownV)} ISK</b><span>экономия по рынку</span></div>` : ''}
                <div><small>Запуск работ</small><b>${iskShort(jobV)} ISK</b></div>
                <div class="is-total"><small>Себестоимость</small><b>${iskShort(total)} ISK</b><span>${root.qty ? iskShort(total / root.qty) + ' ISK / шт.' : ''}</span></div>
            </div>
            ${fails.length ? `<div class="bd-bps-note bd-bps-err">Нет доступа к работам: ${esc(fails.join(', '))}</div>` : ''}
            <h4 class="bd-dlg-h">Сырьё</h4>
            <table class="bd-bps-table"><thead><tr><th>Товар</th><th>Нужно</th><th>Куплено</th><th>Потрачено</th><th>Ср. цена</th><th>Из запасов</th><th>${esc(hub().name)}</th><th>Кто купил</th></tr></thead><tbody>
            ${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="bd-bps-num">${num(r.q)}</td><td class="bd-bps-num">${r.bq ? num(r.bq) : '—'}</td>
                <td class="bd-bps-num">${r.bv ? iskShort(r.bv) : '—'}</td><td class="bd-bps-num">${r.bq ? isk(r.bv / r.bq) : '—'}</td>
                <td class="bd-bps-num">${r.rest ? num(r.rest) + ' · ' + (r.own ? '<span class="bd-good">своё</span>' : iskShort(r.rest * r.pr)) : '—'}</td><td class="bd-bps-num">${r.pr ? isk(r.pr) : '—'}</td><td class="bd-bps-char">${esc(r.who)}</td></tr>`).join('')}
            </tbody></table>
            <h4 class="bd-dlg-h">Работы на производство <span class="bd-dim">— начатые после ${dateRu(main.created || 0)}</span></h4>
            ${jobs.length ? `<table class="bd-bps-table"><thead><tr><th>Чертёж</th><th>Персонаж</th><th>Прогонов</th><th>Начато</th><th>Статус</th><th>Стоимость</th></tr></thead><tbody>
                ${jobs.map((j) => `<tr><td>${esc(jobNames.get(j.blueprint_type_id))}</td><td>${esc(j.char)}</td><td class="bd-bps-num">${num(j.runs)}</td><td>${dateRu(j.start_date)}</td><td>${esc(j.status)}</td><td class="bd-bps-num">${iskShort(j.cost || 0)}</td></tr>`).join('')}
            </tbody></table>` : '<p class="bd-dim">Работ по чертежам этой сборки пока нет.</p>'}
            <p class="bd-dim bd-note">Количества — без ME чертежей и бонусов структур. «Из запасов» — то, что не отмечено купленным, по цене ${esc(hub().name)}.
                <button type="button" class="bd-link" data-rep-start>начать сборку заново с этого момента</button></p>`;
        body.onclick = (e) => {
            if (e.target.closest('[data-rep-start]')) { main.created = Date.now(); save(); openReport(main); }
        };
        body.onchange = null;
    }


    /* ---------- поиск чертежей вне рынка ----------
       В дереве слева только чертежи с рыночной группой. T2/T3 (Nomad и др.)
       на рынке не продаются, групп у них нет — ищем по точному названию
       через ESI /universe/ids (рус. и англ.): сам чертёж или изделие → его чертёж. */
    const offBox = document.getElementById('prod-offmarket');
    const offInput = document.getElementById('prod-tree-search');
    let offSeq = 0;
    async function findOffMarket(q) {
        const my = ++offSeq;
        if (!offBox) return;
        if (q.length < 3) { offBox.innerHTML = ''; return; }
        const names = [q, q + ' Blueprint', q + ' Reaction Formula', 'Чертёж ' + q];
        const found = new Map();
        await Promise.all(['en', 'ru'].map(async (lang) => {
            try {
                const res = await fetch(`${ESI}/universe/ids/?datasource=tranquility&language=${lang}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(names) });
                const j = res.ok ? await res.json() : {};
                (j.inventory_types || []).forEach((t) => found.set(t.id, t.name));
            } catch (e) { /* нет сети — без дополнительного поиска */ }
        }));
        const bps = new Map();
        await Promise.all([...found.keys()].map(async (id) => {
            const t = await typeOf(id);
            if (!t) return;
            const pb = t.produced_by_blueprints ? Object.values(t.produced_by_blueprints) : [];
            const made = pb.find((b) => b.blueprint_activity === 'manufacturing' || b.blueprint_activity === 'reaction');
            if (made) { bps.set(made.blueprint_type_id, null); return; }
            if (await bpOf(id)) bps.set(id, null);           // сам чертёж
        }));
        await Promise.all([...bps.keys()].map(async (id) => { bps.set(id, nameOf(await typeOf(id), id)); }));
        if (my !== offSeq) return;
        // те, что уже есть в дереве рынка, не дублируем
        const inTree = new Set([...document.querySelectorAll('#prod-tree-list .prod-ti[data-tid]')].map((x) => Number(x.dataset.tid)));
        const list = [...bps.entries()].filter(([id]) => !inTree.has(id));
        offBox.innerHTML = list.length ? `<div class="prod-off-head">Вне рынка</div>${list.map(([id, name]) => `<div class="prod-ti" data-tid="${id}" data-name="${esc(name)}">
            <img src="https://images.evetech.net/types/${id}/bp?size=32" alt="" loading="lazy"><span class="prod-ti-name">${esc(name)}</span></div>`).join('')}` : '';
        syncChecks();
    }
    if (offBox && offInput) {
        let offTimer = 0;
        offInput.addEventListener('input', () => { clearTimeout(offTimer); offTimer = setTimeout(() => findOffMarket(offInput.value.trim()), 600); });
        offBox.addEventListener('click', (e) => {
            const ti = e.target.closest('.prod-ti[data-tid]');
            if (ti) window.prodBuildToggle(Number(ti.dataset.tid), ti.dataset.name);
        });
    }

    render();
    // склады — при первом открытии вкладки «Производство»
    let haveStarted = false;
    document.querySelectorAll('nav button[data-tab]').forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.tab === 'production' && !haveStarted) { haveStarted = true; refreshHave(); }
    }));
    if (document.getElementById('production')?.classList.contains('active')) { haveStarted = true; refreshHave(); }
})();
