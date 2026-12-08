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
    const TYPES_KEY = 'evepi.fitTypes';
    const FIT_KEY = 'evepi.fitText';
    const SKILL_SCOPES = 'esi-characters.read_blueprints.v1 esi-skills.read_skillqueue.v1 esi-skills.read_skills.v1 esi-location.read_location.v1 esi-location.read_ship_type.v1';
    const REQ = [[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]];
    const ATTR = { 164: 'charisma', 165: 'intelligence', 166: 'memory', 167: 'perception', 168: 'willpower' };
    const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };
    const num = (n) => Math.round(n).toLocaleString('ru-RU');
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
                const v = { n: t.name, req, rank: a[275] || 0, pa: ATTR[a[180]], sa: ATTR[a[181]], g: t.group_id };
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
        const items = [];
        lines.forEach((l, i) => {
            const head = l.match(/^\[([^,\]]+),?\s*([^\]]*)\]$/);
            if (i === 0 && head) { ship = head[1].trim(); title = head[2].trim(); return; }
            if (/^\[empty .* slot\]$/i.test(l)) return;
            let name = l.replace(/\s+x\d+$/i, '');           // «… x3» — количество
            name = name.split(',')[0].trim();                // «модуль, заряд» — берём модуль, заряд отдельно
            items.push(name);
            const charge = l.split(',')[1];
            if (charge) items.push(charge.replace(/\s+x\d+$/i, '').trim());
        });
        return { ship, title, items: [...new Set(items)] };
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
        return { need, direct, unknown, shipId };
    }

    /* ---------- рекомендации сверх минимума (по составу фита) ---------- */
    const SPEC = {
        Torpedoes: 'Torpedo Specialization', 'Cruise Missiles': 'Cruise Missile Specialization', 'Heavy Missiles': 'Heavy Missile Specialization',
        'Heavy Assault Missiles': 'Heavy Assault Missile Specialization', 'Light Missiles': 'Light Missile Specialization', Rockets: 'Rocket Specialization',
    };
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
        // навыки корпуса — каждый уровень даёт бонусы корабля
        if (needs.shipId) {
            const ship = await typeInfo(needs.shipId);
            Object.keys((ship && ship.req) || {}).forEach((sid) => rec.set(Number(sid), { lv: 5, why: 'бонусы корабля' }));
        }
        return rec;
    }

    /* ---------- персонаж: навыки, атрибуты, очередь ---------- */
    async function charData(c) {
        const id = Number(c.characterId);
        const [sk, at, q] = await Promise.all([
            eveFetchJson(`${ESI}/characters/${id}/skills/?datasource=tranquility`, {}, id),
            eveFetchJson(`${ESI}/characters/${id}/attributes/?datasource=tranquility`, {}, id).catch(() => null),
            eveFetchJson(`${ESI}/characters/${id}/skillqueue/?datasource=tranquility`, {}, id).catch(() => []),
        ]);
        const lv = new Map(); const spIn = new Map();
        (sk.skills || []).forEach((s) => { lv.set(s.skill_id, s.trained_skill_level); spIn.set(s.skill_id, s.skillpoints_in_skill); });
        const queued = new Map();
        (q || []).forEach((x) => { if ((queued.get(x.skill_id) || 0) < x.finished_level) queued.set(x.skill_id, x.finished_level); });
        return { lv, spIn, queued, at: at || { perception: 20, willpower: 20, intelligence: 20, memory: 20, charisma: 19 }, guess: !at };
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
        <label class="fit-who">Персонаж <select class="ct-input fit-char-sel" aria-label="Персонаж для фита"></select></label>
        <textarea class="ct-input fit-text" rows="7" placeholder="Вставьте фит из игры (в окне фитинга — «Копировать в буфер»)"></textarea>
        <div class="fit-tools"><button type="button" class="btn card-add" data-fit-go>Посчитать</button><span class="fit-note"></span></div>
        <div class="fit-out"></div>
        <button type="button" class="ct-modal-close" aria-label="Закрыть">×</button>
    </div>`;
    document.body.appendChild(modal);
    const ta = modal.querySelector('.fit-text');
    const out = modal.querySelector('.fit-out');
    const note = modal.querySelector('.fit-note');
    ta.value = load(FIT_KEY, '');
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

    const rowsHtml = (rows) => `<table class="bd-bps-table fit-table"><thead><tr><th>Навык</th><th>Есть → нужно</th><th>SP</th><th>Время</th><th>Для чего</th></tr></thead><tbody>
        ${rows.map((r) => `<tr${r.queued ? ' class="is-queued"' : ''}><td>${esc(r.name)}${r.queued ? ' <span class="fit-q">в очереди</span>' : ''}</td>
            <td class="bd-bps-num">${ROMAN[r.from]} → ${ROMAN[r.to]}</td><td class="bd-bps-num">${num(r.sp)}</td><td class="bd-bps-num">${dur(r.min)}</td><td class="fit-for">${esc(r.forText)}</td></tr>`).join('')}
    </tbody></table>`;

    async function run() {
        const text = ta.value.trim();
        store(FIT_KEY, text);
        if (!text) return;
        const fit = parseFit(text);
        note.textContent = 'Считаю требования…';
        out.innerHTML = '';
        const needs = await fitNeeds(fit);
        const rec = await recommendations(needs, fit);
        const list = (typeof eveChars === 'function' ? eveChars() : []).filter((c) => String(c.characterId) === sel.value);
        note.textContent = `${fit.ship || 'Корабль?'}${fit.title ? ' · ' + fit.title : ''} — навыков в требованиях: ${needs.need.size}`
            + (needs.unknown.length ? ` · не распознано: ${needs.unknown.join(', ')}` : '');
        if (!list.length) { out.innerHTML = '<p class="bd-dim">Нет персонажей — войдите через «LOG IN with EVE Online».</p>'; return; }
        const blocks = await Promise.all(list.map(async (c) => {
            let ch;
            try { ch = await charData(c); } catch (e) {
                return `<section class="fit-char"><h4>${esc(c.characterName)}</h4><p class="bd-dim">Нет доступа к навыкам.</p>
                    <button type="button" class="btn card-add" data-fit-grant>Дать доступ к навыкам</button></section>`;
            }
            const must = await missing([...needs.need.entries()].map(([id, v]) => [id, { lv: v.lv }]), ch, needs);
            // «сверх минимума» — считаем от состояния после минимума
            const ch2 = { ...ch, lv: new Map(ch.lv), spIn: new Map(ch.spIn) };
            must.forEach((m) => { ch2.lv.set(m.id, m.to); ch2.spIn.set(m.id, spFor(m.t.rank, m.to)); });
            const extra = await missing([...rec.entries()], ch2, null);
            const sumSp = must.reduce((a, r) => a + r.sp, 0);
            const sumMin = must.reduce((a, r) => a + r.min, 0);
            const left = must.filter((r) => !r.queued);
            const head = must.length
                ? `<span class="fit-bad">Не хватает ${must.length} навыков · ${num(sumSp)} SP · ~${dur(sumMin)}</span>${left.length < must.length ? ` <span class="bd-dim">(часть уже в очереди)</span>` : ''}`
                : '<span class="fit-ok">✓ Фит доступен</span>';
            return `<section class="fit-char">
                <h4><img src="https://images.evetech.net/characters/${Number(c.characterId)}/portrait?size=32" alt="" width="24" height="24">${esc(c.characterName)} ${head}</h4>
                ${must.length ? `<p class="fit-sub">Минимум, чтобы фит встал — по порядку обучения</p>${rowsHtml(must)}` : ''}
                ${extra.length ? `<p class="fit-sub">Стоит подтянуть сверх минимума · ${num(extra.reduce((a, r) => a + r.sp, 0))} SP · ~${dur(extra.reduce((a, r) => a + r.min, 0))}</p>${rowsHtml(extra)}` : ''}
                ${ch.guess ? '<p class="bd-dim">Атрибуты персонажа не получены — время по средним атрибутам.</p>' : ''}
            </section>`;
        }));
        out.innerHTML = blocks.join('') + '<p class="bd-dim bd-note">Время — по атрибутам персонажа (с имплантами), без ускорителей. «Сверх минимума» — навыки, влияющие на модули этого фита; урон и танк в цифрах не считаются.</p>';
        store(TYPES_KEY, types);
    }
    modal.querySelector('[data-fit-go]').addEventListener('click', () => { run().catch((e) => { note.textContent = 'Ошибка: ' + (e && e.message || e); }); });
    out.addEventListener('click', (e) => {
        if (e.target.closest('[data-fit-grant]') && typeof eveLogin === 'function') {
            try { sessionStorage.setItem('evepi.returnTab', 'skills'); } catch (err) { /* */ }
            eveLogin(SKILL_SCOPES);
        }
    });
}());
