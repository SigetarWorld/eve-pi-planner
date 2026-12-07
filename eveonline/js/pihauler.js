/* Корабль для планетарки рядом с ником на карточке: [Deluge] / [Epithal].

   Правила:
   1. По навыкам: умеет оба — показываем только Deluge (он лучше).
   2. Оранжевым — если персонаж сидит на этом корабле или корабль лежит
      в ангаре станции/структуры, где персонаж сейчас. Другие системы не
      важны. Корабля рядом нет — текст серый.
   3. Рядом оба (и оба по навыкам) — [Deluge | Epithal]. Рядом ни одного —
      только тот, что позволяют навыки.

   Требования к навыкам (данные ESI, dogma requiredSkill):
     Deluge  (81046) — Upwell Hauler (81032) V + Transport Ships (19719) I
     Epithal (655)   — Gallente Hauler (3340) I

   Права ESI: навыки (esi-skills.read_skills.v1), где персонаж и на чём
   сидит (esi-location.read_location.v1, esi-location.read_ship_type.v1),
   ангар — активы (esi-assets.read_assets.v1, есть в обычном входе).
   Права на навыки и место выдаются кнопкой «Дать доступ к навыкам» на
   вкладке «Прокачка». Без права на навыки метка не показывается.

   Метка вставляется в шапку оригинальной карточки (#accounts .card);
   planets2.js копирует её в карточки вкладки «Планеты» сам. */
(function () {
    'use strict';

    const ESI = 'https://esi.evetech.net/latest';
    const SHIPS = [
        { id: 81046, name: 'Deluge', need: [[81032, 5], [19719, 1]] },
        { id: 655, name: 'Epithal', need: [[3340, 1]] },
    ];
    const REFRESH_MS = 10 * 60000;
    const info = new Map();          // имя персонажа (lower) → { can:Set, here:Set, seat:id }
    const accounts = document.getElementById('accounts');
    if (!accounts) return;

    const hasScope = (c, s) => {
        const sc = c && c.scopes;
        if (!sc) return false;
        return (Array.isArray(sc) ? sc : String(sc).split(/\s+/)).includes(s);
    };
    const get = (url, id) => eveFetchJson(`${ESI}${url}${url.includes('?') ? '&' : '?'}datasource=tranquility`, {}, id);

    async function loadChar(c) {
        const id = Number(c.characterId);
        if (!hasScope(c, 'esi-skills.read_skills.v1')) return null;
        const skills = await get(`/characters/${id}/skills/`, id);
        const lvl = new Map((skills.skills || []).map((s) => [s.skill_id, s.trained_skill_level]));
        const can = new Set(SHIPS.filter((sh) => sh.need.every(([sid, l]) => (lvl.get(sid) || 0) >= l)).map((sh) => sh.name));

        const here = new Set();
        let seat = 0;
        if (hasScope(c, 'esi-location.read_ship_type.v1')) {
            try {
                const ship = await get(`/characters/${id}/ship/`, id);
                seat = ship.ship_type_id;
                SHIPS.forEach((sh) => { if (sh.id === seat) here.add(sh.name); });
            } catch (e) { /* нет данных о корабле */ }
        }
        if (hasScope(c, 'esi-location.read_location.v1') && hasScope(c, 'esi-assets.read_assets.v1')) {
            try {
                const loc = await get(`/characters/${id}/location/`, id);
                const place = loc.station_id || loc.structure_id;
                if (place) {
                    const types = new Set(SHIPS.map((sh) => sh.id));
                    for (let page = 1; page <= 20; page++) {
                        // eslint-disable-next-line no-await-in-loop
                        const items = await get(`/characters/${id}/assets/?page=${page}`, id);
                        items.forEach((it) => {
                            if (types.has(it.type_id) && it.location_id === place && it.location_flag === 'Hangar') {
                                here.add(SHIPS.find((sh) => sh.id === it.type_id).name);
                            }
                        });
                        if (items.length < 1000) break;
                    }
                }
            } catch (e) { /* активы или место недоступны — считаем, что рядом нет */ }
        }
        return { can, here, seat };
    }

    /* Текст и цвет метки по правилам */
    function tagOf(d) {
        const near = SHIPS.map((sh) => sh.name).filter((n) => d.here.has(n) && d.can.has(n));
        if (near.length) return { text: `[${near.join(' | ')}]`, on: true };
        const best = SHIPS.map((sh) => sh.name).find((n) => d.can.has(n));
        return best ? { text: `[${best}]`, on: false } : null;
    }
    function titleOf(d) {
        const parts = [];
        parts.push('Умеет: ' + (d.can.size ? [...d.can].join(', ') : 'ни Deluge, ни Epithal'));
        const seat = SHIPS.find((sh) => sh.id === d.seat);
        if (seat) parts.push('Сидит на: ' + seat.name);
        const hangar = [...d.here].filter((n) => !seat || n !== seat.name);
        parts.push(hangar.length ? 'В ангаре рядом: ' + hangar.join(', ') : 'В ангаре рядом: нет');
        return parts.join(' · ');
    }

    /* Вставка метки в шапку карточек — только если она изменилась (иначе
       planets2.js зря перестраивал бы свои карточки) */
    function decorate() {
        accounts.querySelectorAll('.card[data-name]').forEach((card) => {
            const d = info.get(String(card.dataset.name).toLowerCase());
            card.querySelectorAll('.uv-head .ct-pilot-name').forEach((nameEl) => {
                let el = nameEl.nextElementSibling && nameEl.nextElementSibling.classList.contains('pi-ship') ? nameEl.nextElementSibling : null;
                const t = d && tagOf(d);
                if (!t) { if (el) el.remove(); return; }
                const cls = 'pi-ship' + (t.on ? ' is-near' : '');
                const title = titleOf(d);
                // подсказка сайта живёт в data-tip (title сайт сам переносит туда)
                if (el && el.textContent === t.text && el.className === cls && el.dataset.tip === title) return;
                if (!el) { el = document.createElement('span'); nameEl.after(el); }
                if (el.className !== cls) el.className = cls;
                if (el.textContent !== t.text) el.textContent = t.text;
                el.dataset.tip = title;
            });
        });
    }

    let busy = false;
    let lastAt = 0;
    async function refresh(soft) {
        if (busy || typeof eveChars !== 'function') return;
        if (soft && Date.now() - lastAt < 2 * 60000) return;
        busy = true;
        lastAt = Date.now();
        try {
            const list = eveChars();
            await Promise.all(list.map(async (c) => {
                try {
                    const d = await loadChar(c);
                    if (d) info.set(String(c.characterName || '').toLowerCase(), d);
                } catch (e) { /* персонаж недоступен — без метки */ }
            }));
            decorate();
        } finally { busy = false; }
    }

    // новые/перестроенные карточки — вернуть метки (без лишних записей)
    let t = 0;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(decorate, 150); })
        .observe(accounts, { childList: true, subtree: true });

    setTimeout(refresh, 3000);                 // после входа и обновления токенов
    setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
})();
