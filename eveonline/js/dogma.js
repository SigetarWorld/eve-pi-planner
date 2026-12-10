/* Точный расчёт фитинга по dogma-данным игры — как в клиенте и Pyfa.
   Типы, эффекты и атрибуты — EVE Ref (ref-data.everef.net): в отличие от ESI,
   там у модификаторов есть skill_type_id и group_id.
   Порядок операций и штраф за стакинг — как в клиенте EVE. */
(function () {
    'use strict';
    const REF = 'https://ref-data.everef.net';
    const KEY = 'evepi.dogma2';
    const TTL = 7 * 864e5;
    let cache;
    try { cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { cache = {}; }
    if (!cache.at || Date.now() - cache.at > TTL) cache = { at: Date.now(), t: {}, e: {}, a: {} };
    let saveTimer = 0;
    const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (e) { /* */ } }, 300); };
    const pend = new Map();
    // ход загрузки — для экрана ожидания на вкладке «Фиты» (событие evepi:dogma {total, done})
    const prog = { total: 0, done: 0 };
    const tell = () => { document.dispatchEvent(new CustomEvent('evepi:dogma', { detail: { total: prog.total, done: prog.done } })); if (prog.done >= prog.total) { prog.total = 0; prog.done = 0; } };
    function get(kind, id, url, pack) {
        if (cache[kind][id] !== undefined) return Promise.resolve(cache[kind][id]);
        const k = kind + id;
        if (!pend.has(k)) {
            prog.total++;
            pend.set(k, fetch(REF + url).then((r) => (r.ok ? r.json() : null)).then((j) => { cache[kind][id] = j ? pack(j) : null; save(); return cache[kind][id]; })
                .catch(() => null).finally(() => { prog.done++; tell(); }));
        }
        return pend.get(k);
    }
    const nm = (n) => (n && typeof n === 'object' ? n.ru || n.en || '' : n || '');
    const typeOf = (id) => get('t', id, `/types/${id}`, (j) => {
        const a = {}; Object.values(j.dogma_attributes || {}).forEach((x) => { a[x.attribute_id] = x.value; });
        return { n: nm(j.name), en: j.name && j.name.en, g: j.group_id, c: j.category_id, a, e: Object.keys(j.dogma_effects || {}).map(Number) };
    });
    /* У EVE Ref модификаторы с фильтром по группе/навыку идут дважды: копия из ESI без фильтра
       и настоящая с фильтром — копию без фильтра выбрасываем, иначе бонус применится дважды. */
    const FILTERED = new Set(['LocationGroupModifier', 'LocationRequiredSkillModifier', 'OwnerRequiredSkillModifier']);
    const effectOf = (id) => get('e', id, `/dogma_effects/${id}`, (j) => {
        const all = (j.modifiers || []).map((m) => ({ d: m.domain, f: m.func, t: m.modified_attribute_id, s: m.modifying_attribute_id, op: m.operator, g: m.group_id, sk: m.skill_type_id }));
        const base = (m) => [m.d, m.f, m.t, m.s, m.op].join('|');
        const hasFilter = (m) => m.g != null || m.sk != null;
        const seen = new Set();
        const m = all.filter((x) => {
            if (FILTERED.has(x.f) && !hasFilter(x) && all.some((y) => y !== x && hasFilter(y) && base(y) === base(x))) return false;
            const k = base(x) + '|' + x.g + '|' + x.sk;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
        return { c: j.effect_category, m };
    });
    const attrOf = (id) => get('a', id, `/dogma_attributes/${id}`, (j) => ({ d: j.default_value || 0, st: !!j.stackable }));

    const REQ_ATTRS = [182, 183, 184, 1285, 1289, 1290];
    const NO_PENALTY_CAT = new Set([6, 8, 16, 20, 32]);   // корабль, заряд, навык, имплант, подсистема
    const PEN = Array.from({ length: 12 }, (_, i) => Math.exp(-((i / 2.67) ** 2)));
    const OPS = [-1, 0, 1, 2, 3, 4, 5, 6, 7];
    const PENALIZABLE = new Set([0, 1, 4, 5, 6]);

    async function pool(list, fn, n = 24) {
        const out = []; let i = 0;
        await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
        return out;
    }

    /* fit: { ship, modules:[{typeId, manual:{cpu,pg}}], skills: Map(typeId→level), implants:[typeId] } */
    async function evaluate(fit) {
        const items = [];
        const add = (typeId, kind, extra) => items.push(Object.assign({ typeId, kind }, extra));
        add(fit.ship, 'ship');
        add(0, 'char');
        fit.modules.forEach((m) => {
            add(m.typeId, 'mod', { manual: m.manual });
            if (m.charge) { const mod = items[items.length - 1]; add(m.charge, 'charge', { parent: mod }); mod.charge = items[items.length - 1]; }
        });
        (fit.drones || []).forEach((d) => add(d.typeId, 'drone', { qty: d.qty || 1 }));
        fit.skills.forEach((lv, id) => { if (lv > 0) add(id, 'skill', { lv }); });
        (fit.implants || []).forEach((id) => add(id, 'impl'));
        const types = await pool(items, (it) => (it.typeId ? typeOf(it.typeId) : Promise.resolve({ a: {}, e: [], c: 1 })));
        items.forEach((it, i) => {
            const t = types[i] || { a: {}, e: [], c: 0 };
            it.t = t;
            it.base = Object.assign({}, t.a);
            if (it.kind === 'skill') it.base[280] = it.lv;
            if (it.manual) { if (it.manual.cpu != null) it.base[50] = it.manual.cpu; if (it.manual.pg != null) it.base[30] = it.manual.pg; }
            it.req = new Set(REQ_ATTRS.map((a) => t.a[a]).filter(Boolean));
        });
        const effIds = [...new Set(items.flatMap((it) => it.t.e))].filter((id) => id !== 132);   // 132 — уровень навыка, задаём сами
        const effs = new Map((await pool(effIds, effectOf)).map((e, i) => [effIds[i], e]));
        const ship = items[0]; const ch = items[1];
        const onShip = items.filter((it) => it.kind === 'mod');
        const owned = items.filter((it) => it.kind === 'charge' || it.kind === 'drone');
        const cats = fit.active ? [0, 1, 4] : [0, 4];   // active — модули включены (харденеры, бустеры), как в Pyfa
        const onChar = items.filter((it) => it.kind === 'skill' || it.kind === 'impl');
        // модификаторы: цель → атрибут → список
        const mods = new Map();
        const push = (tgt, attr, m) => { const k = tgt.__i + ':' + attr; if (!mods.has(k)) mods.set(k, []); mods.get(k).push(m); };
        items.forEach((it, i) => { it.__i = i; });
        items.forEach((src) => {
            src.t.e.forEach((eid) => {
                const e = effs.get(eid);
                // пассивные и «в сети»; включённые — кроме маскировки (она режет скорость)
                if (!e || !(src.kind === 'mod' || src.kind === 'charge' ? (src.t.g === 330 ? [0, 4] : cats) : [0, 4]).includes(e.c)) return;
                e.m.forEach((m) => {
                    const dom = m.d === 'itemID' ? src : m.d === 'shipID' ? ship : m.d === 'charID' ? ch
                        : m.d === 'otherID' ? (src.kind === 'mod' ? src.charge : src.kind === 'charge' ? src.parent : null) : null;
                    if (!dom) return;
                    let targets;
                    if (m.f === 'ItemModifier') targets = [dom];
                    else {
                        const loc = dom === ship ? onShip : dom === ch ? onChar : [];
                        if (m.f === 'LocationModifier') targets = loc;
                        else if (m.f === 'LocationGroupModifier') targets = loc.filter((x) => x.t.g === m.g);
                        else if (m.f === 'LocationRequiredSkillModifier') { const sk = m.sk == null || m.sk === -1 ? src.typeId : m.sk; targets = loc.filter((x) => x.req.has(sk)); }
                        else if (m.f === 'OwnerRequiredSkillModifier') targets = owned.filter((x) => x.req.has(m.sk == null || m.sk === -1 ? src.typeId : m.sk));
                        else return;
                    }
                    targets.forEach((tg) => push(tg, m.t, { src, s: m.s, op: m.op }));
                });
            });
        });
        const attrIds = new Set();
        mods.forEach((list, k) => { attrIds.add(Number(k.split(':')[1])); list.forEach((m) => attrIds.add(m.s)); });
        [48, 11, 50, 30, ...(fit.shipAttrs || []), ...(fit.modAttrs || []), ...(fit.wantAttrs || [])].forEach((a) => attrIds.add(a));
        const ameta = new Map((await pool([...attrIds], attrOf)).map((a, i) => [[...attrIds][i], a || { d: 0, st: true }]));
        const memo = new Map();
        function val(it, attr) {
            const k = it.__i + ':' + attr;
            if (memo.has(k)) return memo.get(k);
            memo.set(k, it.base[attr] != null ? it.base[attr] : (ameta.get(attr) || { d: 0 }).d);   // защита от циклов
            let v = it.base[attr] != null ? it.base[attr] : (ameta.get(attr) || { d: 0 }).d;
            const list = mods.get(k) || [];
            const meta = ameta.get(attr) || { st: true };
            for (const op of OPS) {
                const ms = list.filter((m) => m.op === op);
                if (!ms.length) continue;
                const vals = ms.map((m) => ({ v: val(m.src, m.s), pen: PENALIZABLE.has(op) && !meta.st && !NO_PENALTY_CAT.has(m.src.t.c) }));
                if (op === -1 || op === 7) { v = vals[vals.length - 1].v; continue; }
                if (op === 2) { vals.forEach((x) => { v += x.v; }); continue; }
                if (op === 3) { vals.forEach((x) => { v -= x.v; }); continue; }
                const mul = vals.map((x) => ({ m: op === 6 ? 1 + x.v / 100 : op === 1 || op === 5 ? (x.v ? 1 / x.v : 1) : x.v, pen: x.pen }));
                mul.filter((x) => !x.pen).forEach((x) => { v *= x.m; });
                const pen = mul.filter((x) => x.pen);
                [pen.filter((x) => x.m > 1), pen.filter((x) => x.m < 1)].forEach((g) => {
                    g.sort((a, b) => Math.abs(b.m - 1) - Math.abs(a.m - 1)).forEach((x, i) => { v *= 1 + (x.m - 1) * (PEN[i] || 0); });
                });
            }
            memo.set(k, v);
            return v;
        }
        const rows = onShip.map((it) => ({ typeId: it.typeId, effects: it.t.e, a: Object.fromEntries((fit.modAttrs || []).map((x) => [x, val(it, x)])), cpu: val(it, 50), pg: val(it, 30), baseCpu: it.base[50] || 0, basePg: it.base[30] || 0 }));
        return {
            cpuOut: val(ship, 48), pgOut: val(ship, 11), rows,
            ship: Object.fromEntries((fit.shipAttrs || []).map((a) => [a, val(ship, a)])),
            cpuUse: rows.reduce((a, r) => a + r.cpu, 0), pgUse: rows.reduce((a, r) => a + r.pg, 0),
            items, val, char: ch, shipItem: ship,
        };
    }

    window.evepiDogma = { evaluate, typeOf, effectOf };
})();
