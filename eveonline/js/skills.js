/* Вкладка «Прокачка»: план освоения навыков (очередь обучения) персонажей.

   Данные — ESI /characters/{id}/skillqueue/ (право esi-skills.read_skillqueue.v1)
   и /characters/{id}/skills/ (esi-skills.read_skills.v1, для суммы SP).
   Эти права не входят в обычный вход: если у персонажа их нет, в его
   блоке кнопка «Дать доступ к навыкам» — повторный вход с этими правами.

   Выбор персонажей — список-меню «Персонажи: N», как на «Планетах»:
   стоит галочка — план персонажа показывается. Выбор хранится в
   localStorage (evepi.skillsHidden — кого НЕ показывать, чтобы новые
   персонажи сразу были видны).

   Названия навыков — /universe/types/{id}/?language=ru, кэш в
   localStorage (evepi.skillNames), запрашиваются один раз. */
(function () {
    'use strict';

    const root = document.getElementById('skills');
    if (!root) return;

    // вместе с навыками — где персонаж и на чём сидит: для метки [Deluge]/[Epithal] у ника (pihauler.js)
    const SKILL_SCOPES = 'esi-characters.read_blueprints.v1 esi-skills.read_skillqueue.v1 esi-skills.read_skills.v1 esi-location.read_location.v1 esi-location.read_ship_type.v1';
    const HIDDEN_KEY = 'evepi.skillsHidden';
    const NAMES_KEY = 'evepi.skillNames';
    const ESI = 'https://esi.evetech.net/latest';

    const btn = document.getElementById('sk-chars-btn');
    const menu = document.getElementById('sk-chars');
    const body = document.getElementById('sk-body');
    const refreshBtn = document.getElementById('sk-refresh');

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* без памяти — не страшно */ } };
    const chars = () => (typeof eveChars === 'function' ? eveChars() : []);
    const portrait = (id) => `https://images.evetech.net/characters/${encodeURIComponent(id)}/portrait?size=64`;
    const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];

    let hidden = new Set(load(HIDDEN_KEY, []).map(Number));
    const names = load(NAMES_KEY, {});
    const cache = new Map();      // characterId → { queue, sp, error, at }
    let timer = 0;

    /* ---------- список-меню персонажей ---------- */
    function renderMenu() {
        const list = chars();
        const shown = list.filter((c) => !hidden.has(Number(c.characterId))).length;
        btn.textContent = list.length ? `Персонажи: ${shown} из ${list.length}` : 'Персонажи: 0';
        menu.innerHTML = list.length ? list.map((c) => {
            const id = Number(c.characterId);
            return `<label class="eve-char sk-char">
                <img class="eve-char-img" src="${portrait(id)}" alt="" width="24" height="24">
                <span class="eve-char-name">${esc(c.characterName || 'Персонаж')}</span>
                <input type="checkbox" class="eve-char-check" data-sk-check="${id}"${hidden.has(id) ? '' : ' checked'}>
            </label>`;
        }).join('') + '<p class="eve-char-check-label">☑ — план персонажа показывается</p>'
            : '<p class="eve-chars-note">Нет подключённых персонажей — «LOG IN with EVE Online» вверху.</p>';
    }
    function openMenu(open) {
        menu.hidden = !open;
        btn.setAttribute('aria-expanded', String(open));
    }
    btn.addEventListener('click', () => openMenu(menu.hidden));
    document.addEventListener('click', (e) => {
        if (!menu.hidden && !e.target.closest('#sk-chars, #sk-chars-btn')) openMenu(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) openMenu(false); });
    menu.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-sk-check]');
        if (!cb) return;
        const id = Number(cb.dataset.skCheck);
        if (cb.checked) hidden.delete(id); else hidden.add(id);
        save(HIDDEN_KEY, [...hidden]);
        renderMenu();
        render();
        loadAll(false);
    });

    /* ---------- данные ---------- */
    const hasScopes = (c) => {
        const sc = c && c.scopes;
        if (!Array.isArray(sc) && typeof sc !== 'string') return true;   // неизвестно — пробуем запросить
        const list = Array.isArray(sc) ? sc : sc.split(/\s+/);
        return list.includes('esi-skills.read_skillqueue.v1');
    };

    async function skillNames(ids) {
        const need = [...new Set(ids)].filter((id) => !names[id]);
        // по 8 запросов одновременно
        for (let i = 0; i < need.length; i += 8) {
            await Promise.all(need.slice(i, i + 8).map(async (id) => {
                try {
                    const r = await fetch(`${ESI}/universe/types/${id}/?datasource=tranquility&language=ru`);
                    if (r.ok) names[id] = (await r.json()).name;
                } catch (e) { /* имя подставим кодом */ }
            }));
        }
        if (need.length) save(NAMES_KEY, names);
    }

    async function loadChar(c, force) {
        const id = Number(c.characterId);
        const old = cache.get(id);
        if (!force && old && Date.now() - old.at < 5 * 60000) return;
        if (!hasScopes(c)) { cache.set(id, { error: 'scope', at: Date.now() }); return; }
        try {
            if (force && typeof eveForceFresh === 'function') eveForceFresh();
            const [queue, skills] = await Promise.all([
                eveFetchJson(`${ESI}/characters/${id}/skillqueue/?datasource=tranquility`, {}, id),
                eveFetchJson(`${ESI}/characters/${id}/skills/?datasource=tranquility`, {}, id).catch(() => null),
            ]);
            await skillNames(queue.map((q) => q.skill_id));
            cache.set(id, { queue, sp: skills && skills.total_sp, unalloc: skills && skills.unallocated_sp, at: Date.now() });
        } catch (e) {
            const msg = String(e && e.message || e);
            cache.set(id, { error: /403|scope|forbidden/i.test(msg) ? 'scope' : msg, at: Date.now() });
        }
    }

    async function loadAll(force) {
        const list = chars().filter((c) => !hidden.has(Number(c.characterId)));
        list.forEach((c) => { if (force || !cache.has(Number(c.characterId))) cache.set(Number(c.characterId), Object.assign({}, cache.get(Number(c.characterId)) || {}, { loading: true })); });
        render();
        await Promise.all(list.map((c) => loadChar(c, force)));
        render();
    }

    /* ---------- вывод ---------- */
    const num = (n) => Math.round(n).toLocaleString('ru-RU');
    function left(ms) {
        if (ms <= 0) return 'готово';
        const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
        return (d ? d + ' д ' : '') + (d || h ? h + ' ч ' : '') + mm + ' мин';
    }
    const when = (t) => new Date(t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

    function charBlock(c) {
        const id = Number(c.characterId);
        const d = cache.get(id) || {};
        const head = `<div class="sk-head">
            <img class="sk-ava" src="${portrait(id)}" alt="" width="40" height="40">
            <div class="sk-who"><h3 class="sk-name">${esc(c.characterName || 'Персонаж')}</h3>
                <span class="sk-sp">${d.sp ? num(d.sp) + ' SP' : ''}${d.unalloc ? ` · свободно ${num(d.unalloc)} SP` : ''}</span></div>
            ${d.queue && d.queue.length ? sumHtml(d.queue) : ''}
        </div>`;
        let inner;
        if (d.error === 'scope') {
            inner = `<div class="sk-note">Нет доступа к навыкам этого персонажа.
                <button type="button" class="btn card-add sk-grant" data-sk-grant>Дать доступ к навыкам</button>
                <span class="sk-dim">Откроется вход EVE — выберите там этого персонажа.</span></div>`;
        } else if (d.error) {
            inner = `<div class="sk-note sk-err">Не удалось загрузить: ${esc(d.error)}</div>`;
        } else if (!d.queue) {
            inner = '<div class="sk-note sk-dim">Загрузка…</div>';
        } else if (!d.queue.length) {
            inner = '<div class="sk-note sk-dim">Очередь обучения пуста</div>';
        } else {
            inner = '<ol class="sk-list">' + d.queue.slice().sort((a, b) => a.queue_position - b.queue_position).map((q, i) => rowHtml(q, i)).join('') + '</ol>';
        }
        return `<section class="sk-card">${head}${inner}</section>`;
    }

    function sumHtml(queue) {
        const last = queue.reduce((m, q) => (q.finish_date && q.finish_date > m ? q.finish_date : m), '');
        const paused = !queue.some((q) => q.finish_date);
        return `<div class="sk-sum">${paused ? '<span class="sk-paused">очередь на паузе</span>'
            : `<span>навыков: <b>${queue.length}</b></span><span>до конца: <b>${left(new Date(last) - Date.now())}</b></span><span class="sk-dim">${when(last)}</span>`}</div>`;
    }

    function rowHtml(q, i) {
        const now = Date.now();
        const start = q.start_date ? new Date(q.start_date).getTime() : 0;
        const end = q.finish_date ? new Date(q.finish_date).getTime() : 0;
        const active = start && end && start <= now && now < end;
        // доля уровня: по времени для текущего, иначе по SP (если навык уже начинали)
        let pct = 0;
        if (active) pct = (now - start) / (end - start);
        else if (q.level_end_sp > q.level_start_sp && q.training_start_sp > q.level_start_sp && !start) pct = (q.training_start_sp - q.level_start_sp) / (q.level_end_sp - q.level_start_sp);
        pct = Math.max(0, Math.min(1, pct));
        const name = names[q.skill_id] || ('Навык #' + q.skill_id);
        const lvl = ROMAN[q.finished_level] || q.finished_level;
        return `<li class="sk-row${active ? ' is-active' : ''}">
            <span class="sk-pos">${i + 1}</span>
            <span class="sk-skill" title="${esc(name)} ${lvl}">${esc(name)}</span>
            <span class="sk-lvl" title="уровень ${q.finished_level}">${Array.from({ length: 5 }, (_, k) => `<i class="${k < q.finished_level - 1 ? 'on' : k === q.finished_level - 1 ? 'new' : ''}"></i>`).join('')}<b>${lvl}</b></span>
            <span class="sk-time">${end ? (active ? left(end - now) : when(end)) : '—'}</span>
            <span class="sk-bar"><span style="width:${(pct * 100).toFixed(1)}%"></span></span>
        </li>`;
    }

    function render() {
        renderMenu();
        const list = chars();
        if (!list.length) {
            body.innerHTML = '<p class="sk-empty">Подключите персонажа — «LOG IN with EVE Online» вверху. Здесь появится его план освоения навыков.</p>';
            return;
        }
        const shown = list.filter((c) => !hidden.has(Number(c.characterId)));
        body.innerHTML = shown.length ? shown.map(charBlock).join('')
            : '<p class="sk-empty">Отметьте персонажей в списке «Персонажи» — их план прокачки появится здесь.</p>';
    }

    body.addEventListener('click', (e) => {
        if (e.target.closest('[data-sk-grant]') && typeof eveLogin === 'function') {
            // после входа вернуться сюда, на «Прокачку», а не на «Планеты»
            try { sessionStorage.setItem('evepi.returnTab', 'skills'); } catch (err) { /* */ }
            eveLogin(SKILL_SCOPES);
        }
    });
    refreshBtn.addEventListener('click', () => loadAll(true));

    /* Загружаем при открытии вкладки, пока она открыта — обновляем таймеры раз в минуту */
    function isOpen() { return root.classList.contains('active'); }
    document.querySelectorAll('nav button[data-tab]').forEach((b) => b.addEventListener('click', () => {
        setTimeout(() => {
            if (isOpen()) {
                loadAll(false);
                clearInterval(timer);
                timer = setInterval(() => { if (isOpen()) render(); else clearInterval(timer); }, 60000);
            }
        }, 0);
    }));
    if (isOpen()) loadAll(false); else renderMenu();
})();
