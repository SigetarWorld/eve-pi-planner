(async () => {
    // Для анонса заполните название, жанр, этап и число страниц.
    const next = { title: '', genre: '', stage: '', ready: null, total: null };
    const byId = id => document.getElementById('comic-' + id);
    if (next.title) byId('next-name').textContent = next.title;
    if (next.genre || next.stage) byId('stage').textContent = [next.genre, next.stage].filter(Boolean).join(' · ');
    else if (next.title) byId('stage').hidden = true;
    if (Number.isInteger(next.ready) && next.ready >= 0 && next.total > 0 && next.ready <= next.total) {
        const bar = byId('progress').querySelector('progress');
        bar.max = next.total;
        bar.value = next.ready;
        byId('pages').textContent = 'Готово страниц: ' + next.ready + ' из ' + next.total;
        byId('progress').hidden = false;
        if (!next.genre && !next.stage) byId('stage').hidden = true;
    }
    const link = document.querySelector('.comic-latest');
    try {
        const response = await fetch('/comics/issues.json', { cache: 'no-cache' });
        if (!response.ok) throw Error();
        const issues = await response.json();
        const bytes = issues.reduce((sum, item) => sum + item.bytes, 0);
        byId('count').textContent = issues.length;
        byId('covers').textContent = issues.filter(item => item.cover).length;
        byId('size').textContent = (bytes / 1048576).toLocaleString('ru-RU', {maximumFractionDigits: 2}) + ' МБ';
        const issue = issues[0];
        if (!issue) {
            byId('title').textContent = 'Здесь появится первый выпуск.';
            return;
        }
        link.href = '/comics/' + encodeURIComponent(issue.file);
        link.target = '_blank';
        link.rel = 'noopener';
        byId('title').textContent = issue.title;
        link.setAttribute('aria-label', 'Читать ' + issue.title);
        if (issue.cover) {
            const img = link.querySelector('img');
            img.onerror = () => { img.onerror = null; img.src = '/img/comics.svg'; };
            img.src = '/comics/' + encodeURIComponent(issue.cover);
        }
    } catch {
        byId('title').textContent = 'Открыть каталог';
    }
})();
