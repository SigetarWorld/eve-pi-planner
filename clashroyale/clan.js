(async () => {
    'use strict';
    const id = key => document.getElementById(key);
    const format = n => Number.isFinite(n) ? n.toLocaleString('ru-RU') : '—';
    const roles = {leader:'Глава', coLeader:'Соруководитель', elder:'Старейшина', admin:'Старейшина', member:'Участник'};
    const labels = Array.from(document.querySelectorAll('th'), th => th.textContent);
    const table = document.querySelector('.table-wrap table');
    function showEmpty(message) {
        id('stamp').textContent = message;
        id('empty').hidden = false;
    }
    let data;
    const url = 'https://raw.githubusercontent.com/SigetarWorld/eve-pi-planner/clan-data/clan.json';
    async function read(source) {
        const response = await fetch(source === url ? url + '?v=' + Math.floor(Date.now()/60000) : source, {cache:'no-cache', signal: AbortSignal.timeout(12000)});
        if (!response.ok) throw Error();
        const value = await response.json();
        if (value && (value.tag !== '#9QY9U88J' || !Array.isArray(value.memberList))) throw Error();
        return value;
    }
    const dateTime = new Intl.DateTimeFormat('ru-RU', {day:'2-digit', month:'2-digit', year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'});
    let saved = false;
    function stamp() {
        if (!data) return;
        const age = Math.floor((Date.now() - Date.parse(data.updatedAt))/60000);
        const stale = age >= 30;
        id('stamp').classList.toggle('stale', stale || saved);
        id('stamp').textContent = (saved ? 'Сохранённые данные · ' : '') + 'Выгрузка ' + dateTime.format(new Date(data.updatedAt)) +
            (stale ? ' · задержка обновления' : '');
    }
    async function refresh() {
        try {
            const fresh = await read(url);
            if (!fresh) throw Error();
            // Не пересоздаём строки при повторном получении того же снимка.
            if (data && data.updatedAt === fresh.updatedAt) {
                saved = false;
                stamp();
                return;
            }
            data = fresh;
            saved = false;
        } catch {
            if (!data) {
                try { data = await read('clan.json'); } catch { /* Нет локальной копии */ }
                if (!data) return showEmpty('Статистика пока недоступна');
            }
            saved = true;
        }
        id('empty').hidden = true;
        id('name').textContent = data.name;
        id('region').textContent = data.region || '';
        id('description').hidden = !data.description;
        if (data.description) {
            id('description').textContent = data.description;
            id('description').hidden = false;
        }
        stamp();
        id('members').textContent = format(data.members) + ' / 50';
        id('score').textContent = format(data.clanScore);
        id('war').textContent = format(data.clanWarTrophies);
        id('donations').textContent = format(data.donationsPerWeek);
        id('entry').textContent = format(data.requiredTrophies);
        document.querySelector('.metrics').hidden = false;
        id('roster').hidden = false;
        render();
    }
    const day = 86400000;
    function updateActivity(now = Date.now()) {
        for (const clock of table.querySelectorAll('time')) {
            const elapsed = Math.max(0, now - Date.parse(clock.dateTime));
            const minutes = Math.floor(elapsed / 60000);
            const label = Math.floor(minutes / 1440) + ' д ' + Math.floor(minutes / 60) % 24 + ' ч ' + minutes % 60 + ' мин';
            if (clock.textContent !== label) clock.textContent = label;
            const row = clock.closest('tr');
            row.classList.toggle('idle-warning', elapsed > 3 * day && elapsed <= 6 * day);
            row.classList.toggle('idle-danger', elapsed > 6 * day);
        }
    }
    function render() {
        if (!data) return;
        const term = id('search').value.trim().toLowerCase();
        const key = id('sort').value;
        const players = data.memberList.filter(p => (p.name + ' ' + p.tag).toLowerCase().includes(term));
        players.sort((a,b) => {
            const rank = a.clanRank - b.clanRank;
            if (key === 'clanRank') return rank;
            if (key === 'lastSeen' || key === 'oldest') {
                const x = Date.parse(a.lastSeen), y = Date.parse(b.lastSeen);
                if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(y) - Number.isFinite(x) || rank;
                return (key === 'oldest' ? x-y : y-x) || rank;
            }
            return (b[key] ?? -1) - (a[key] ?? -1) || rank;
        });
        const fragment = document.createDocumentFragment();
        // Как группы биомов в Valheim, ограничиваем высоту каждого слоя.
        let group;
        for (const [index, p] of players.entries()) {
            if (index % 8 === 0) {
                group = document.createElement('tbody');
                fragment.append(group);
            }
            const row = document.createElement('tr');
            group.append(row);
            const link = document.createElement('a');
            link.textContent = p.name;
            link.href = 'https://royaleapi.com/player/' + encodeURIComponent(p.tag.slice(1));
            link.target = '_blank';
            link.rel = 'noopener';
            const tag = document.createElement('small');
            tag.textContent = p.tag;
            row.insertCell().textContent = format(p.clanRank);
            row.insertCell().append(link, tag);
            row.insertCell().textContent = roles[p.role] || 'Участник';
            for (const stat of ['trophies','donations','donationsReceived']) {
                const cell = row.insertCell();
                cell.dataset.label = labels[cell.cellIndex];
                cell.textContent = format(p[stat]);
            }
            const seen = row.insertCell();
            seen.dataset.label = labels[seen.cellIndex];
            const time = Date.parse(p.lastSeen);
            if (Number.isFinite(time)) {
                const clock = document.createElement('time');
                clock.dateTime = new Date(time).toISOString();
                seen.append(clock);
            } else {
                seen.textContent = '—';
            }
        }
        table.replaceChildren(table.tHead, fragment);
        updateActivity();
        id('count').textContent = players.length;
        id('none').hidden = players.length > 0;
    }
    id('search').addEventListener('input',render);
    id('sort').addEventListener('change',render);
    await refresh();
    setInterval(() => { stamp(); updateActivity(); }, 60000);
    setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateActivity(); refresh(); } });
})();
