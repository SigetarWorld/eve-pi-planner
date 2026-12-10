/* «Прокачка» → кнопка «Фит»: вставляешь фит (текст EFT из игры) и выбираешь
   персонажа — видно, каких навыков не хватает, сколько их учить
   и что стоит подтянуть сверх минимума.

   Требования к навыкам — ESI /universe/types/{id} (dogma-атрибуты
   requiredSkill1..6 и их уровни), рекурсивно с предварительными навыками.
   Ранг навыка — атрибут 275, основной/вторичный атрибут — 180/181.
   Навыки, атрибуты и очередь персонажа — ESI (право esi-skills.read_skills.v1
   и esi-skills.read_skillqueue.v1, кнопка «Дать доступ к навыкам»).
   Время: SP в минуту = основной атрибут + вторичный / 2. */
(function () {
    'use strict';

    const root = document.getElementById('skills');
    const openBtn = document.getElementById('sk-fit-btn');
    if (!root || !openBtn) return;

    const ESI = 'https://esi.evetech.net/latest';
    const TYPES_KEY = 'evepi.fitTypes4';
    const MANUAL_KEY = 'evepi.fitManual';     // CPU/энергосеть абиссальных модулей, введённые вручную
    const FIT_KEY = 'evepi.fitText';
    const SKILL_SCOPES = 'esi-clones.read_implants.v1 esi-characters.read_blueprints.v1 esi-skills.read_skillqueue.v1 esi-skills.read_skills.v1 esi-location.read_location.v1 esi-location.read_ship_type.v1';
    const REQ = [[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]];
    const ATTR = { 164: 'charisma', 165: 'intelligence', 166: 'memory', 167: 'perception', 168: 'willpower' };
    const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };
    const num = (n) => Math.round(n).toLocaleString('ru-RU');
    const plural = (n, one, few, many) => { const a = n % 10; const b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };
    const spFor = (rank, lv) => (lv <= 0 ? 0 : Math.ceil(250 * rank * Math.pow(Math.sqrt(32), lv - 1)));
    function dur(min) {
        const m = Math.round(min); const d = Math.floor(m / 1440); const h = Math.floor((m % 1440) / 60);
        return d ? `${d} д ${h} ч` : h ? `${h} ч ${m % 60} мин` : `${m % 60} мин`;
    }

    /* ---------- типы: имя (рус.), требования, ранг, атрибуты — кэш ---------- */
    const types = load(TYPES_KEY, {});
    const pending = new Map();
    function typeInfo(id) {
        if (types[id]) return Promise.resolve(types[id]);
        if (!pending.has(id)) {
            pending.set(id, fetch(`${ESI}/universe/types/${id}/?datasource=tranquility&language=ru`).then((r) => (r.ok ? r.json() : null)).then((t) => {
                if (!t) return null;
                const a = {}; (t.dogma_attributes || []).forEach((x) => { a[x.attribute_id] = x.value; });
                const req = {};
                REQ.forEach(([s, l]) => { if (a[s]) req[a[s]] = a[l] || 1; });
                const ef = new Set((t.dogma_effects || []).map((x) => x.effect_id));
                const v = { n: t.name, req, rank: a[275] || 0, pa: ATTR[a[180]], sa: ATTR[a[181]], g: t.group_id,
                    // фитинг: расход CPU/энергосети, выход корабля, множители модулей и ригов
                    cpu: a[50] || 0, pg: a[30] || 0, cpuOut: a[48] || 0, pgOut: a[11] || 0,
                    cpuMult: a[202] || 0, pgMult: a[145] || 0, cpuPct: a[424] || 0, pgAdd: a[549] || 0, drawback: a[1138] || 0,
                    wpn: ef.has(40) || ef.has(42), launcher: ef.has(40) };   // пусковая / турель
                if (!a[50] && !a[30] && /^Abyssal /i.test(t.name)) v.dyn = true;   // у абиссальных свои значения
                types[id] = v;
                return v;
            }).catch(() => null));
        }
        return pending.get(id);
    }
    async function idsByName(names) {
        const map = new Map();
        for (let i = 0; i < names.length; i += 400) {
            const part = names.slice(i, i + 400);
            await Promise.all(['en', 'ru'].map(async (lang) => {
                try {
                    const r = await fetch(`${ESI}/universe/ids/?datasource=tranquility&language=${lang}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) });
                    const j = r.ok ? await r.json() : {};
                    (j.inventory_types || []).forEach((t) => map.set(t.name.toLowerCase(), t.id));
                } catch (e) { /* */ }
            }));
        }
        return map;
    }

    /* ---------- разбор фита (формат EFT) ---------- */
    function parseFit(text) {
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        let ship = ''; let title = '';
        const items = []; const cargo = [];
        const mods = new Map();      // установленные модули и риги → количество (строки без «xN»)
        lines.forEach((l, i) => {
            const head = l.match(/^\[([^,\]]+),?\s*([^\]]*)\]$/);
            if (i === 0 && head) { ship = head[1].trim(); title = head[2].trim(); return; }
            if (/^\[empty .* slot\]$/i.test(l)) return;
            if (!/\sx\d+$/i.test(l) && !/\/offline$/i.test(l)) {
                const m = l.split(',')[0].trim();
                mods.set(m, (mods.get(m) || 0) + 1);
            }
            let name = l.replace(/\s+x\d+$/i, '');           // «… x3» — количество
            name = name.split(',')[0].trim();                // «модуль, заряд» — берём модуль, заряд отдельно
            (/\sx\d+$/i.test(l) ? cargo : items).push(name);   // «xN» — дроны и груз: на доступность фита не влияют
            const charge = l.split(',')[1];
            if (charge) items.push(charge.replace(/\s+x\d+$/i, '').trim());
        });
        const clean = (a) => [...new Set(a.map((x) => x.replace(/\s*\/offline$/i, '')))];
        const core = clean(items);
        return { ship, title, items: core, cargo: clean(cargo).filter((n) => !core.includes(n)), mods };
    }

    /* ---------- требования фита: навык → уровень, для чего ---------- */
    async function fitNeeds(fit) {
        const names = [fit.ship, ...fit.items].filter(Boolean);
        const ids = await idsByName(names);
        const unknown = names.filter((n) => !ids.has(n.toLowerCase()));
        const need = new Map();     // skillId → { lv, for:Set }
        const direct = new Set();   // навыки, которых требуют сами предметы
        const shipId = ids.get((fit.ship || '').toLowerCase());
        async function add(id, from, depth) {
            const t = await typeInfo(id);
            if (!t) return;
            await Promise.all(Object.entries(t.req).map(([sid, lv]) => {
                const s = Number(sid);
                const cur = need.get(s) || { lv: 0, for: new Set() };
                if (lv > cur.lv) cur.lv = lv;
                if (from) { cur.for.add(from); direct.add(s); }
                need.set(s, cur);
                return add(s, null, depth + 1);              // предварительные навыки
            }));
        }
        await Promise.all(names.map((n) => { const id = ids.get(n.toLowerCase()); return id ? add(id, n, 0) : null; }));
        // риги: ESI не отдаёт их требования — навык риггинга по названию рига (I — чтобы поставить)
        const rigSkills = new Map();
        (fit.items || []).forEach((n) => { const sk = rigSkillOf(n); if (sk) { if (!rigSkills.has(sk)) rigSkills.set(sk, []); rigSkills.get(sk).push(n); } });
        if (rigSkills.size) {
            const rids = await idsByName([...rigSkills.keys(), 'Jury Rigging']);
            for (const [sk, list] of rigSkills) {
                const id = rids.get(sk.toLowerCase());
                if (!id) continue;
                const cur = need.get(id) || { lv: 0, for: new Set() };
                cur.lv = Math.max(cur.lv, 1);
                list.forEach((n) => cur.for.add(n));
                need.set(id, cur);
                await add(id, null, 1);                      // Jury Rigging и т.д.
            }
        }
        return { need, direct, unknown, shipId, rigSkills };
    }

    /* ---------- рекомендации сверх минимума (по составу фита) ---------- */
    const SPEC = {
        Torpedoes: 'Torpedo Specialization', 'Cruise Missiles': 'Cruise Missile Specialization', 'Heavy Missiles': 'Heavy Missile Specialization',
        'Heavy Assault Missiles': 'Heavy Assault Missile Specialization', 'Light Missiles': 'Light Missile Specialization', Rockets: 'Rocket Specialization',
    };
    /* навык риггинга по названию рига (ESI у ригов требований не отдаёт) */
    function rigSkillOf(name) {
        if (!/^(Small|Medium|Large|Capital) /i.test(name)) return null;
        if (/Bay Loading|Hydraulic Bay|Rocket Fuel|Warhead/i.test(name)) return 'Launcher Rigging';
        const m = name.match(/^(?:Small|Medium|Large|Capital) (Hybrid|Projectile|Energy) (Burst|Collision|Ambit|Locus|Metastasis|Discharge)/i);
        if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} Weapon Rigging`;
        return null;
    }
    /* требования фита + навыки для дронов и груза — в «советую», не в «нужно» */
    async function needsFor(fit) {
        const nd = await fitNeeds(fit);
        const rec = await recommendations(nd, fit);
        if (fit.cargo && fit.cargo.length) {
            const cn = await fitNeeds({ ship: '', items: fit.cargo });
            cn.need.forEach((v, id) => {
                if (!cn.direct.has(id) || v.lv <= ((nd.need.get(id) || {}).lv || 0)) return;
                const cur = rec.get(id);
                rec.set(id, { lv: Math.max(v.lv, cur ? cur.lv : 0), why: cur ? cur.why : 'дроны/груз: ' + [...v.for].join(', ') });
            });
        }
        return { nd, rec };
    }
    async function recommendations(needs, fit) {
        // английские названия навыков-требований — для определения состава
        const enNames = new Set();
        await Promise.all([...needs.need.keys()].map(async (id) => {
            try { const r = await fetch(`${ESI}/universe/types/${id}/?datasource=tranquility&language=en`); if (r.ok) enNames.add((await r.json()).name); } catch (e) { /* */ }
        }));
        const want = [];
        const has = (n) => enNames.has(n);
        if (has('Missile Launcher Operation')) {
            want.push('Warhead Upgrades', 'Rapid Launch', 'Missile Projection', 'Missile Bombardment', 'Target Navigation Prediction', 'Guided Missile Precision');
            Object.keys(SPEC).forEach((w) => { if (has(w)) want.push(SPEC[w]); });
        }
        if (has('Gunnery')) want.push('Rapid Firing', 'Sharpshooter', 'Motion Prediction', 'Surgical Strike', 'Trajectory Analysis');
        if (fit.items.some((n) => /shield booster/i.test(n))) want.push('Shield Compensation', 'Shield Operation');
        if (fit.items.some((n) => /shield/i.test(n))) want.push('Shield Upgrades', 'Shield Management', 'Tactical Shield Manipulation');
        if (fit.items.some((n) => /armor repairer/i.test(n))) want.push('Repair Systems', 'Nanite Operation');
        if (has('Drones')) want.push('Drone Interfacing', 'Drone Avionics', 'Drone Durability');
        want.push('Capacitor Management', 'Capacitor Systems Operation', 'CPU Management', 'Power Grid Management', 'Weapon Upgrades', 'Advanced Weapon Upgrades');
        const ids = await idsByName([...new Set(want)]);
        const rec = new Map();
        await Promise.all([...new Set(want)].map(async (n) => {
            const id = ids.get(n.toLowerCase());
            const t = id && await typeInfo(id);
            if (t) rec.set(id, { lv: t.rank <= 3 ? 5 : 4, why: 'усиливает фит' });
        }));
        // риги с штрафом на оружие: навык риггинга до V — штраф вдвое меньше
        for (const sk of (needs.rigSkills || new Map()).keys()) {
            if (!/Weapon Rigging|Launcher Rigging/.test(sk)) continue;
            const id = (await idsByName([sk])).get(sk.toLowerCase());
            if (id) rec.set(id, { lv: 5, why: sk === 'Launcher Rigging' ? 'меньше штраф рига: CPU пусковых' : 'меньше штраф рига: энергосеть турелей' });
        }
        // навыки корпуса — каждый уровень даёт бонусы корабля
        if (needs.shipId) {
            const ship = await typeInfo(needs.shipId);
            Object.keys((ship && ship.req) || {}).forEach((sid) => rec.set(Number(sid), { lv: 5, why: 'бонусы корабля' }));
        }
        return rec;
    }

    /* ---------- фитинг: точный расчёт по dogma-данным игры (js/dogma.js) ----------
       Навыки, импланты, бонусы корпуса, модули, риги и штраф за стакинг — как в клиенте.
       Варианты «чем добрать» тоже считаются полным пересчётом. */
    const FIT_SKILLS = ['CPU Management', 'Power Grid Management', 'Weapon Upgrades', 'Advanced Weapon Upgrades',
        'Energy Grid Upgrades', 'Electronics Upgrades', 'Shield Upgrades',
        'Launcher Rigging', 'Hybrid Weapon Rigging', 'Projectile Weapon Rigging', 'Energy Weapon Rigging'];
    const IMPLANTS = { cpu: [1, 2, 3, 4, 5, 6].map((n) => `Zainou 'Gypsy' CPU Management EE-60${n}`), pg: [1, 2, 3, 4, 5, 6].map((n) => `Inherent Implants 'Squire' Power Grid Management EG-60${n}`) };
    const ADD_MOD = { cpu: 'Co-Processor II', pg: 'Reactor Control Unit II' };
    // характеристики корабля для вкладки «Фиты»: слоты, ресурсы, защита, скорость, грузовые отсеки
    const STAT_ATTRS = [14, 13, 12, 1137, 102, 101, 482, 55, 263, 265, 9, 37, 552, 4, 70, 76, 564, 38, 283, 1271,
        479, 600, 1281, 208, 209, 210, 211, 192, 271, 272, 273, 274, 267, 268, 269, 270, 109, 110, 111, 113];
    const PROP_ATTRS = [20, 567, 796, 554];   // speedFactor, speedBoostFactor, massAddition, signatureRadiusBonus
    let skillIds = null; let extraIds = null;
    async function fitting(fit, needs, ch) {
        if (!needs.shipId || !fit.mods || !fit.mods.size || !window.evepiDogma) return null;
        if (!skillIds) {
            const m = await idsByName(FIT_SKILLS);
            skillIds = Object.fromEntries(FIT_SKILLS.map((n) => [n, m.get(n.toLowerCase())]));
        }
        if (!extraIds) extraIds = await idsByName([...IMPLANTS.cpu, ...IMPLANTS.pg, ADD_MOD.cpu, ADD_MOD.pg]);
        const manual = load(MANUAL_KEY, {});
        const ids = await idsByName([...fit.mods.keys()]);
        const list = []; const meta = [];
        for (const [name, qty] of fit.mods) {
            const id = ids.get(name.toLowerCase());
            if (!id || id === needs.shipId) continue;
            const t = await typeInfo(id);
            const man = manual[name] || {};
            const m = { name, qty, id, dyn: !!(t && t.dyn), req: t ? Object.keys(t.req).map(Number) : [], at: list.length };
            meta.push(m);
            for (let k = 0; k < qty; k++) list.push({ typeId: id, manual: m.dyn ? { cpu: man.cpu || 0, pg: man.pg || 0 } : null });
        }
        const base = { ship: needs.shipId, modules: list, skills: ch.lv, implants: ch.implants || [] };
        const ev = (o) => evepiDogma.evaluate(Object.assign({}, base, o));
        const r = await ev({ shipAttrs: STAT_ATTRS, modAttrs: PROP_ATTRS });
        const free = (x) => ({ cpu: x.cpuOut - x.cpuUse, pg: x.pgOut - x.pgUse });
        const f0 = free(r);
        const rows = meta.map((m) => { const x = r.rows[m.at]; return { name: m.name, qty: m.qty, cpu: x.cpu, pg: x.pg, baseCpu: x.baseCpu, basePg: x.basePg, dyn: m.dyn }; });
        // как в игре: скорость, масса и разгон — с включённым ускорителем (AB 6731 / MWD 6730; формула клиента)
        const prop = r.rows.find((x) => x.effects.includes(6731) || x.effects.includes(6730));
        if (prop) {
            const st = r.ship; const a = prop.a;
            st.propMass = st[4] + (a[796] || 0);
            st.propVel = st[37] * (1 + (a[20] || 0) * (a[567] || 0) / st.propMass / 100);
            if (prop.effects.includes(6730)) st.propSig = st[552] * (1 + (a[554] || 0) / 100);
        }
        const res = { stats: r.ship, rows, cpuOut: r.cpuOut, pgOut: r.pgOut, cpuUse: r.cpuUse, pgUse: r.pgUse, noImplants: !ch.implants, opts: { cpu: [], pg: [] } };
        const ship = await typeInfo(needs.shipId);
        const cand = new Set([...Object.values(skillIds), ...Object.keys((ship && ship.req) || {}).map(Number), ...meta.flatMap((m) => m.req)].filter(Boolean));
        for (const k of ['cpu', 'pg']) {
            if (f0[k] >= -1e-9) continue;
            const short = -f0[k]; const o = res.opts[k];
            const gainOf = async (o2) => free(await ev(o2))[k] - f0[k];
            for (const sid of cand) {
                const cur = ch.lv.get(sid) || 0;
                if (cur >= 5) continue;
                const g = await gainOf({ skills: new Map(ch.lv).set(sid, 5) });
                if (g > 0.005) o.push({ what: `Навык «${(await typeInfo(sid) || {}).n || sid}» ${ROMAN[cur]} → V`, gain: g, cost: 'время на обучение', skillId: sid });
            }
            const keep = [];
            for (const iid of ch.implants || []) { const t = await evepiDogma.typeOf(iid); if (!t || t.a[331] !== 6) keep.push(iid); }
            let best = null;
            for (const n of IMPLANTS[k]) {
                const iid = extraIds.get(n.toLowerCase());
                if (!iid) continue;
                best = { n, g: await gainOf({ implants: keep.concat(iid) }) };
                if (best.g >= short) break;
            }
            if (best && best.g > 0.005) o.push({ what: `Имплант ${best.n} (слот 6)`, gain: best.g, cost: keep.length < (ch.implants || []).length ? 'заменит имплант в слоте 6' : 'занимает слот 6' });
            const removes = [];
            for (const m of meta) {
                const g = await gainOf({ modules: list.filter((_, i) => i !== m.at) });
                if (g >= short) removes.push({ what: `Снять ${m.name}`, gain: g, cost: 'без этого модуля' });
            }
            removes.sort((a, b) => a.gain - b.gain).slice(0, 3).forEach((x) => o.push(x));
            const am = extraIds.get(ADD_MOD[k].toLowerCase());
            if (am) {
                const g = await gainOf({ modules: list.concat({ typeId: am }) });
                if (g > 0.005) o.push({ what: `${ADD_MOD[k]} вместо модуля в лоу-слоте`, gain: g, cost: 'минус один лоу-модуль (и его расход)' });
            }
            o.forEach((x) => { x.ok = x.gain >= short - 1e-9; x.unit = k === 'cpu' ? 'тф CPU' : 'МВт энергосети'; });
        }
        return res;
    }
    const f2 = (v) => v.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
    function fittingHtml(fx) {
        if (!fx) return '';
        const line = (label, use, out, unit) => {
            const free = out - use;
            return `<div class="fit-res${free < 0 ? ' is-short' : ''}"><span>${label}</span><b>${f2(use)} / ${f2(out)} ${unit}</b>
                <span>${free < 0 ? `не хватает <b>${f2(-free)}</b>` : `свободно ${f2(free)}`}</span>
                <i style="--p:${Math.min(1, out ? use / out : 0)}"></i></div>`;
        };
        const opts = (list, unit, title, cls) => (list.length ? `<table class="bd-bps-table fit-table fit-opts"><colgroup><col><col class="fit-c-gain"><col class="fit-c-minus"></colgroup>
            <thead><tr><th class="${cls}">${title}</th><th>Даёт</th><th>Минус</th></tr></thead><tbody>
            ${list.map((x) => `<tr${x.ok ? '' : ' class="is-weak"'}><td>${esc(x.what)}</td><td class="bd-bps-num">+${f2(x.gain)} ${unit}</td><td class="fit-for">${esc(x.cost)}</td></tr>`).join('')}
        </tbody></table>` : '');
        const dyn = fx.rows.filter((r) => r.dyn);
        const usage = `<details class="fit-usage"><summary>Расход по модулям — сверить с игрой</summary>
            <table class="bd-bps-table fit-table"><thead><tr><th>Модуль</th><th>Шт.</th><th>CPU, тф</th><th>Энергосеть, МВт</th></tr></thead><tbody>
            ${fx.rows.slice().sort((a, b) => b.cpu * b.qty - a.cpu * a.qty).map((r) => `<tr><td>${esc(r.name)}</td><td class="bd-bps-num">${r.qty}</td><td class="bd-bps-num">${f2(r.cpu * r.qty)}</td><td class="bd-bps-num">${f2(r.pg * r.qty)}</td></tr>`).join('')}
            </tbody></table></details>`;
        return `<p class="fit-sub">Фитинг — точный расчёт: навыки${fx.noImplants ? '' : ', импланты'}, бонусы корабля, модули, риги</p>
            ${fx.noImplants ? '<p class="fit-warn">Импланты персонажа не учтены — нет доступа к ним. <button type="button" class="btn card-add" data-fit-grant>Дать доступ</button></p>' : ''}
            ${line('CPU', fx.cpuUse, fx.cpuOut, 'тф')}${line('Энергосеть', fx.pgUse, fx.pgOut, 'МВт')}${usage}
            ${['cpu', 'pg'].map((k) => {
                const list = fx.opts[k];
                if (!list.length) return '';
                const unit = k === 'cpu' ? 'тф' : 'МВт';
                const what = k === 'cpu' ? 'CPU' : 'энергосети';
                const good = list.filter((x) => x.skillId || /^Имплант/.test(x.what));
                const bad = list.filter((x) => !(x.skillId || /^Имплант/.test(x.what)));
                return opts(good, unit, `Не хватает ${what} — без потерь: навыки и импланты`, 'fit-sub-good')
                    + opts(bad, unit, `Не хватает ${what} — с потерями: снять или заменить`, 'fit-sub-bad');
            }).join('')}
            ${dyn.length ? `<div class="fit-dyn"><span class="bd-dim">У абиссальных модулей характеристики свои — впишите из игры:</span>
                ${dyn.map((r) => `<label>${esc(r.name)} <input type="number" step="0.01" min="0" class="ct-input" data-man="${esc(r.name)}" data-k="cpu" value="${r.baseCpu || ''}" placeholder="CPU"> тф
                <input type="number" step="0.01" min="0" class="ct-input" data-man="${esc(r.name)}" data-k="pg" value="${r.basePg || ''}" placeholder="МВт"> МВт</label>`).join('')}</div>` : ''}`;
    }

    /* ---------- персонаж: навыки, атрибуты, очередь ---------- */
    const hasScope = (c, sc) => { const st = typeof eveCharById === 'function' ? eveCharById(Number(c.characterId)) : null; return [].concat((st && st.scopes) || c.scopes || []).join(' ').includes(sc); };
    async function charData(c) {
        const id = Number(c.characterId);
        const [sk, at, q, imp] = await Promise.all([
            eveFetchJson(`${ESI}/characters/${id}/skills/?datasource=tranquility`, {}, id),
            eveFetchJson(`${ESI}/characters/${id}/attributes/?datasource=tranquility`, {}, id).catch(() => null),
            eveFetchJson(`${ESI}/characters/${id}/skillqueue/?datasource=tranquility`, {}, id).catch(() => []),
            hasScope(c, 'esi-clones.read_implants.v1') ? eveFetchJson(`${ESI}/characters/${id}/implants/?datasource=tranquility`, {}, id).catch(() => null) : null,
        ]);
        const lv = new Map(); const spIn = new Map();
        (sk.skills || []).forEach((s) => { lv.set(s.skill_id, s.trained_skill_level); spIn.set(s.skill_id, s.skillpoints_in_skill); });
        const queued = new Map();
        (q || []).forEach((x) => { if ((queued.get(x.skill_id) || 0) < x.finished_level) queued.set(x.skill_id, x.finished_level); });
        return { lv, spIn, queued, implants: Array.isArray(imp) ? imp : null, at: at || { perception: 20, willpower: 20, intelligence: 20, memory: 20, charisma: 19 }, guess: !at };
    }

    /* недостающее по списку «навык → уровень», в порядке «сначала предварительные» */
    async function missing(list, ch, needs) {
        const rows = [];
        const seen = new Set();
        async function visit(id, lv, why) {
            if (seen.has(id + ':' + lv)) return;
            seen.add(id + ':' + lv);
            const t = await typeInfo(id);
            if (!t) return;
            for (const [p, plv] of Object.entries(t.req)) await visit(Number(p), plv, null);   // сначала предварительные
            const have = ch.lv.get(id) || 0;
            if (have >= lv) return;
            const ex = rows.find((r) => r.id === id);
            if (ex) { if (lv > ex.to) ex.to = lv; if (why) ex.why = why; return; }
            rows.push({ id, name: t.n, from: have, to: lv, t, why });
        }
        for (const [id, v] of list) await visit(id, v.lv, v.why);
        rows.forEach((r) => {
            const rate = (ch.at[r.t.pa] || 20) + (ch.at[r.t.sa] || 20) / 2;        // SP в минуту
            r.sp = Math.max(0, spFor(r.t.rank, r.to) - Math.max(ch.spIn.get(r.id) || 0, spFor(r.t.rank, r.from)));
            r.min = r.sp / rate;
            r.queued = (ch.queued.get(r.id) || 0) >= r.to;
            r.forText = r.why || (needs && needs.need.get(r.id) && [...needs.need.get(r.id).for].join(', ')) || 'предварительный навык';
        });
        return rows;
    }

    /* ---------- окно ---------- */
    const modal = document.createElement('div');
    modal.className = 'ct-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `<div class="ct-modal-box fit-box">
        <h3 class="ct-modal-title">Фит — навыки персонажей</h3>
        <div class="fit-cols">
            <div class="fit-left">
                <label class="fit-who">Персонаж <select class="ct-input fit-char-sel" aria-label="Персонаж для фита"></select></label>
                <textarea class="ct-input fit-text" placeholder="Вставьте фит из игры (в окне фитинга — «Копировать в буфер»)"></textarea>
                <div class="fit-tools"><button type="button" class="btn card-add" data-fit-go>Посчитать</button></div>
                <span class="fit-note"></span>
            </div>
            <div class="fit-out"></div>
        </div>
        <button type="button" class="ct-modal-close" aria-label="Закрыть">×</button>
    </div>`;
    document.body.appendChild(modal);
    const ta = modal.querySelector('.fit-text');
    const out = modal.querySelector('.fit-out');
    const note = modal.querySelector('.fit-note');
    const squeeze = (t) => t.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim()).join('\n');
    const fitRows = () => { ta.rows = Math.max(6, Math.min(40, ta.value.split('\n').length + 1)); };
    ta.value = squeeze(load(FIT_KEY, ''));
    fitRows();
    ta.addEventListener('paste', () => setTimeout(() => { ta.value = squeeze(ta.value); fitRows(); }, 0));
    ta.addEventListener('input', fitRows);
    const close = () => { modal.hidden = true; openBtn.focus(); };
    const sel = modal.querySelector('.fit-char-sel');
    const CHAR_KEY = 'evepi.fitChar';
    function fillChars() {
        const list = typeof eveChars === 'function' ? eveChars() : [];
        const cur = String(load(CHAR_KEY, ''));
        sel.innerHTML = list.length ? list.map((c) => `<option value="${Number(c.characterId)}"${String(c.characterId) === cur ? ' selected' : ''}>${esc(c.characterName)}</option>`).join('')
            : '<option value="">нет персонажей</option>';
    }
    sel.addEventListener('change', () => { store(CHAR_KEY, sel.value); if (ta.value.trim() && out.innerHTML) run(); });
    openBtn.addEventListener('click', () => { fillChars(); modal.hidden = false; ta.focus(); });
    modal.querySelector('.ct-modal-close').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });

    const rowsHtml = (list) => { const rows = list.filter((r) => r.queued).concat(list.filter((r) => !r.queued && r.must), list.filter((r) => !r.queued && !r.must)); return `<table class="bd-bps-table fit-table fit-skills"><colgroup><col><col class="fit-c-lv"><col class="fit-c-sp"><col class="fit-c-time"><col class="fit-c-for"></colgroup><thead><tr><th>Навык</th><th>Есть → нужно</th><th>SP</th><th>Время</th><th>Для чего</th></tr></thead><tbody>
        ${rows.map((r) => `<tr${r.queued ? ' class="is-queued"' : ''}><td>${esc(r.name)}${r.queued ? ' <span class="fit-q">в очереди</span>' : ''}${r.must ? ' <span class="fit-need">нужно</span>' : ''}</td>
            <td class="bd-bps-num">${ROMAN[r.from]} → ${ROMAN[r.to]}</td><td class="bd-bps-num">${num(r.sp)}</td><td class="bd-bps-num">${dur(r.min)}</td><td class="fit-for">${esc(r.forText)}</td></tr>`).join('')}
    </tbody></table>`; };

    /* разбор одного персонажа: недостающие навыки, «сверх минимума», фитинг и итог «фит доступен» */
    async function analyze(fit, needs, rec, c) {
        let ch;
        try { ch = await charData(c); } catch (e) { return { noAccess: true }; }
        const fx = await fitting(fit, needs, ch).catch(() => null);
        // навыки, которые дают CPU/энергосеть: если без них фит не включается — в минимум
        // (самый быстрый из достаточных, или все, если по одному не хватает), остальные — «подтянуть»
        const fitSkills = [];
        if (fx) {
            for (const k of ['cpu', 'pg']) {
                const sk = fx.opts[k].filter((x) => x.skillId);
                if (!sk.length) continue;
                const timed = await Promise.all(sk.map(async (x) => ({ x, rows: await missing([[x.skillId, { lv: 5, why: `+${f2(x.gain)} ${x.unit}` }]], ch, null) })));
                const okOnes = timed.filter((t) => t.x.ok).sort((a, b) => a.rows.reduce((s2, r) => s2 + r.min, 0) - b.rows.reduce((s2, r) => s2 + r.min, 0));
                timed.forEach((t) => {
                    const inMust = okOnes.length ? t === okOnes[0] : true;
                    fitSkills.push({ id: t.x.skillId, why: `${inMust ? 'чтобы хватило ' + (k === 'cpu' ? 'CPU' : 'энергосети') + ': ' : ''}+${f2(t.x.gain)} ${t.x.unit}`, must: inMust });
                });
            }
        }
        const must = await missing([...needs.need.entries()].map(([id, v]) => [id, { lv: v.lv }])
            .concat(fitSkills.filter((f) => f.must).map((f) => [f.id, { lv: 5, why: f.why }])), ch, needs);
        // «сверх минимума» — считаем от состояния после минимума
        const ch2 = { ...ch, lv: new Map(ch.lv), spIn: new Map(ch.spIn) };
        must.forEach((m) => { ch2.lv.set(m.id, m.to); ch2.spIn.set(m.id, spFor(m.t.rank, m.to)); });
        const recAll = new Map(rec);
        fitSkills.filter((f) => !f.must).forEach((f) => recAll.set(f.id, { lv: 5, why: f.why }));
        const extra = await missing([...recAll.entries()], ch2, null);
        must.forEach((r) => { r.must = true; });
        const all = must.concat(extra);
        const ok = !must.length && !(fx && (fx.cpuUse > fx.cpuOut + 1e-6 || fx.pgUse > fx.pgOut + 1e-6));
        return { ch, fx, must, extra, all, ok };
    }

    async function run() {
        ta.value = squeeze(ta.value);
        fitRows();
        const text = ta.value.trim();
        store(FIT_KEY, text);
        if (!text) return;
        const fit = parseFit(text);
        note.textContent = 'Считаю требования…';
        out.innerHTML = '';
        const { nd: needs, rec } = await needsFor(fit);
        const list = (typeof eveChars === 'function' ? eveChars() : []).filter((c) => String(c.characterId) === sel.value);
        note.textContent = `${fit.ship || 'Корабль?'}${fit.title ? ' · ' + fit.title : ''} — навыков в требованиях: ${needs.need.size}`
            + (needs.unknown.length ? ` · не распознано: ${needs.unknown.join(', ')}` : '');
        if (!list.length) { out.innerHTML = '<p class="bd-dim">Нет персонажей — войдите через «LOG IN with EVE Online».</p>'; return; }
        const blocks = await Promise.all(list.map(async (c) => {
            const r = await analyze(fit, needs, rec, c);
            if (r.noAccess) {
                return `<section class="fit-char"><h4>${esc(c.characterName)}</h4><p class="bd-dim">Нет доступа к навыкам.</p>
                    <button type="button" class="btn card-add" data-fit-grant>Дать доступ к навыкам</button></section>`;
            }
            const { ch, fx, must, all } = r;
            const allSp = all.reduce((a, r) => a + r.sp, 0);
            const allMin = all.reduce((a, r) => a + r.min, 0);
            const head = all.length
                ? `<span class="${must.length ? 'fit-bad' : 'fit-adv'}">Советую изучить ${all.length === 1 ? 'навык' : `${all.length} ${plural(all.length, 'навык', 'навыка', 'навыков')}`} · ${num(allSp)} SP · ~${dur(allMin)}</span>${all.some((r) => r.queued) ? ' <span class="bd-dim">(часть уже в очереди)</span>' : ''}`
                : '<span class="fit-ok">✓ Все навыки для фита есть</span>';
            const fitShort = fx && (fx.cpuUse > fx.cpuOut || fx.pgUse > fx.pgOut)
                ? ` <span class="fit-bad">· не хватает ${fx.cpuUse > fx.cpuOut ? 'CPU' : ''}${fx.cpuUse > fx.cpuOut && fx.pgUse > fx.pgOut ? ' и ' : ''}${fx.pgUse > fx.pgOut ? 'энергосети' : ''}</span>` : '';
            return `<section class="fit-char">
                <div class="fit-verdict ${r.ok ? 'is-ok' : 'is-no'}">${r.ok ? '✓ Фит доступен' : '✗ Фит пока недоступен'}<small>${r.ok ? 'все навыки есть, CPU и энергосети хватает' : [must.length ? `не хватает ${must.length} ${plural(must.length, 'навыка', 'навыков', 'навыков')}` : '', fx && fx.cpuUse > fx.cpuOut ? 'не хватает CPU' : '', fx && fx.pgUse > fx.pgOut ? 'не хватает энергосети' : ''].filter(Boolean).join(' · ')}</small></div>
                <h4><img src="https://images.evetech.net/characters/${Number(c.characterId)}/portrait?size=32" alt="" width="24" height="24">${esc(c.characterName)} ${head}${fitShort}</h4>
                ${all.length ? `${rowsHtml(all)}${must.length ? '<p class="bd-dim fit-legend">«нужно» — без этих навыков фит не встанет; остальные усиливают фит.</p>' : ''}` : ''}
                ${fittingHtml(fx)}
                ${ch.guess ? '<p class="bd-dim">Атрибуты персонажа не получены — время по средним атрибутам.</p>' : ''}
            </section>`;
        }));
        out.innerHTML = blocks.join('') + '<p class="bd-dim bd-note">Время — по атрибутам персонажа (с имплантами), без ускорителей. «Сверх минимума» — навыки, влияющие на модули этого фита; урон и танк в цифрах не считаются. Фитинг считается по игровым данным так же, как в клиенте; бустеры и флотские бонусы не учитываются.</p>';
        store(TYPES_KEY, types);
    }
    /* для вкладки «Фиты» (js/fits.js): итог по фиту для персонажа и открыть окно с фитом */
    const needsCache = new Map();
    window.evepiFit = {
        parse: parseFit,
        async verdict(text, charId) {
            const fit = parseFit(text);
            if (!needsCache.has(text)) needsCache.set(text, needsFor(fit));
            const { nd, rec } = await needsCache.get(text);
            const c = (typeof eveChars === 'function' ? eveChars() : []).find((x) => String(x.characterId) === String(charId));
            if (!c) return null;
            const r = await analyze(fit, nd, rec, c);
            store(TYPES_KEY, types);
            return r.noAccess ? { noAccess: true } : { skills: r.all.map((x) => ({ name: x.name, from: x.from, to: x.to, sp: x.sp, min: x.min, queued: x.queued, must: !!x.must, why: x.forText })), opts: r.fx ? r.fx.opts : null, stats: r.fx && r.fx.stats, cpu: r.fx ? [r.fx.cpuUse, r.fx.cpuOut] : null, pg: r.fx ? [r.fx.pgUse, r.fx.pgOut] : null, ok: r.ok, must: r.must.length, cpuShort: r.fx ? Math.max(0, r.fx.cpuUse - r.fx.cpuOut) : 0, pgShort: r.fx ? Math.max(0, r.fx.pgUse - r.fx.pgOut) : 0, min: r.must.reduce((x, y) => x + y.min, 0) };
        },
        open(text, charId) {
            fillChars();
            if (charId) { sel.value = String(charId); store(CHAR_KEY, sel.value); }
            ta.value = squeeze(text); fitRows();
            modal.hidden = false;
            run().catch((e) => { note.textContent = 'Ошибка: ' + (e && e.message || e); });
        },
    };
    modal.querySelector('[data-fit-go]').addEventListener('click', () => { run().catch((e) => { note.textContent = 'Ошибка: ' + (e && e.message || e); }); });
    out.addEventListener('change', (e) => {
        const inp = e.target.closest('[data-man]');
        if (!inp) return;
        const m = load(MANUAL_KEY, {});
        m[inp.dataset.man] = Object.assign(m[inp.dataset.man] || {}, { [inp.dataset.k]: Number(inp.value) || 0 });
        store(MANUAL_KEY, m);
        run();
    });
    out.addEventListener('click', (e) => {
        if (e.target.closest('[data-fit-grant]') && typeof eveLogin === 'function') {
            try { sessionStorage.setItem('evepi.returnTab', 'skills'); } catch (err) { /* */ }
            eveLogin(SKILL_SCOPES);
        }
    });
}());
