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
    function nodeHtml(n, depth) {
        const row = `<span class="bd-row">
            <img src="${icon(n.id)}" alt="" width="24" height="24" loading="lazy">
            <span class="bd-name">${esc(n.name)}</span>
            <span class="bd-qty">× ${num(n.qty)}</span>
            ${n.bpId ? `<span class="bd-how">${ACT[n.act] || ''}, прогонов: ${num(n.runs)}</span>` : ''}
        </span>`;
        if (!n.kids.length) return `<li class="bd-leaf">${row}</li>`;
        return `<li><details${depth < 2 ? ' open' : ''}><summary>${row}</summary>
            <ul class="bd-tree">${n.kids.map((k) => nodeHtml(k, depth + 1)).join('')}</ul></details></li>`;
    }
    function leaves(n, acc) {
        if (!n.kids.length) { const a = acc.get(n.id) || { id: n.id, name: n.name, qty: 0 }; a.qty += n.qty; acc.set(n.id, a); }
        n.kids.forEach((k) => leaves(k, acc));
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
    async function rawGroups(root) {
        const raw = [...(root.kids.length ? leaves(root, new Map()) : new Map()).values()];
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
        const chips = list.map((c) => `<span class="bd-chip is-on bd-char" data-charid="${Number(c.characterId)}">
            <img src="https://images.evetech.net/characters/${Number(c.characterId)}/portrait?size=32" alt="" width="24" height="24">
            <span class="bd-pick-name">${esc(c.characterName || 'Персонаж')}</span></span>`).join('');
        return `<div class="bd-panel">
            <h3 class="bd-title">Персонажи <span>${list.length}</span></h3>
            <div class="bd-chips">${chips || '<span class="bd-dim">Отметьте персонажей в списке «Персонажи» вверху вкладки.</span>'}</div>
        </div>`;
    }
    document.addEventListener('evepi:prodchars', () => render());

    let seq = 0;
    async function render() {
        syncChecks();
        if (!picked.length) {
            host.innerHTML = charsRow() + `<div class="bd-panel bd-empty">Отметьте галочкой чертежи в дереве слева — они появятся здесь, а ниже их сборка.</div>`;
            return;
        }
        const chips = picked.map((p, i) => `<div class="bd-chip${p.on === false ? '' : ' is-on'}" data-bd-chip="${i}" title="Показать / скрыть сборку">
            <img src="${icon(p.id, true)}" alt="" width="24" height="24">
            <span class="bd-pick-name">${esc(p.name.replace(/ Blueprint$| Reaction Formula$/, ''))}</span>
            <button type="button" class="eve-char-drop" data-bd-del="${i}" aria-label="Убрать">&times;</button>
        </div>`).join('');
        host.innerHTML = charsRow() + `<div class="bd-panel">
                <h3 class="bd-title">Выбранные чертежи <span>${shown().length} из ${picked.length}</span>
                    <button type="button" class="bd-link" data-bd-all="1">показать все</button>
                    <button type="button" class="bd-link" data-bd-clear>очистить</button></h3>
                <div class="bd-chips">${chips}</div>
            </div>
            <div class="bd-panel">
                <h3 class="bd-title">Сборка
                    <button type="button" class="bd-link" data-bd-open="1">раскрыть всё</button>
                    <button type="button" class="bd-link" data-bd-open="0">свернуть</button></h3>
                <div class="bd-out"><p class="bd-dim">Считаю сборку…</p></div>
            </div>`;
        const list = shown();
        const out = host.querySelector('.bd-out');
        if (!list.length) { out.innerHTML = '<p class="bd-dim">Нажмите на плашку чертежа выше, чтобы показать его сборку.</p>'; return; }
        const my = ++seq;
        const roots = await Promise.all(list.map(buildRoot));
        const groups = await Promise.all(roots.map(rawGroups));
        if (my !== seq) return;                       // пока считали, выбор изменился

        /* колонка чертежа: свои вкладки «Сборка» / «Сырьё» и прогоны справа */
        out.innerHTML = `<div class="bd-cols">${roots.map((r, k) => {
            const p = list[k];
            const i = picked.indexOf(p);
            const v = p.view === 'raw' ? 'raw' : 'tree';
            const rawHtml = groups[k].map((g) => `<li class="bd-group"><span>${esc(g.name)}</span></li>`
                + g.items.map((x) => `<li><img src="${icon(x.id)}" alt="" width="20" height="20" loading="lazy"><span class="bd-name">${esc(x.name)}</span><span class="bd-qty">${num(x.qty)}</span></li>`).join('')).join('');
            return `<div class="bd-col" data-bd-col="${i}" data-view="${v}">
                <div class="bd-col-head">
                    <button type="button" class="bd-tab" data-bd-view="tree" aria-selected="${v === 'tree'}">Сборка</button>
                    <button type="button" class="bd-tab" data-bd-view="raw" aria-selected="${v === 'raw'}">Сырьё</button>
                    <label class="bd-runs">прогонов <input type="number" min="1" step="1" value="${p.runs || 1}" data-bd-runs="${i}" class="ct-input"></label>
                </div>
                <div class="bd-pane bd-pane-tree"><ul class="bd-tree bd-root">${nodeHtml(r, 0)}</ul></div>
                <div class="bd-pane bd-pane-raw">
                    <div class="bd-row bd-col-title"><img src="${icon(r.id)}" alt="" width="24" height="24"><span class="bd-name">${esc(r.name)}</span><span class="bd-qty">× ${num(r.qty)}</span></div>
                    <ul class="bd-raw bd-raw-col">${rawHtml}</ul>
                </div>
            </div>`;
        }).join('')}</div>
            <p class="bd-dim bd-note">Количества без учёта эффективности чертежей (ME) и бонусов структур.</p>`;
    }

    /* ---------- галочки в дереве слева ---------- */
    function syncChecks() {
        treeList.querySelectorAll('.prod-ti[data-tid]').forEach((ti) => {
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
        const i = picked.findIndex((p) => p.id === id);
        if (i >= 0) picked.splice(i, 1); else picked.push({ id, name: name || `#${id}`, runs: 1, on: true });
        save();
        render();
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
        if (e.target.closest('[data-bd-all]')) { picked.forEach((p) => { p.on = true; }); save(); render(); return; }
        const chip = e.target.closest('[data-bd-chip]');
        if (chip && !e.target.closest('[data-bd-del]')) {
            const p = picked[Number(chip.dataset.bdChip)];
            if (p) { p.on = p.on === false; save(); render(); }
            return;
        }
        const del = e.target.closest('[data-bd-del]');
        if (del) { picked.splice(Number(del.dataset.bdDel), 1); save(); render(); return; }
        if (e.target.closest('[data-bd-clear]')) { picked = []; save(); render(); return; }
        const op = e.target.closest('[data-bd-open]');
        if (op) host.querySelectorAll('.bd-out details').forEach((d) => { d.open = op.dataset.bdOpen === '1'; });
    });

    render();
})();
