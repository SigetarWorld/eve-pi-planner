(async () => {
    const byId = id => document.getElementById('comic-' + id);
    const link = document.querySelector('.comic-latest');
    try {
        const response = await fetch('/comics/issues.json', { cache: 'no-cache' });
        if (!response.ok) throw Error();
        const issues = await response.json();
        const bytes = issues.reduce((sum, item) => sum + item.bytes, 0);
        byId('count').textContent = issues.length;
        byId('covers').textContent = issues.filter(item => item.cover).length;
        byId('size').textContent = (bytes / 1048576).toLocaleString('ru-RU', {maximumFractionDigits: 2}) + ' МБ';
        const teaser = document.querySelector('.comic-teaser');
        const first = issues.find(item => item.file === '202701_02 - Valheim - Хроники Валеры - 01.pdf');
        if (teaser && first) teaser.href = '/comics/' + encodeURIComponent(first.file) + '#page=43';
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
