/* Сравниваем остатки, а не сделки. Переводы между выбранными складами
   компенсируются до разделения изменений на приход и расход. */
const whFlow = (() => {
    const names = PI_BY_LEVEL[1];
    const keys = day => Object.keys(day || {}).sort();
    const same = (a, b) => keys(a).join('|') === keys(b).join('|');
    const qty = (day, owner, n) => owner ? day[owner].items[n] || 0
        : Object.values(day).reduce((s, o) => s + (o.items[n] || 0), 0);
    const meta = (day, owner) => owner ? day[owner].flow : day[keys(day)[0]].totalFlow;

    // Храним только первое значение и сумму приростов за день.
    // Сумма снижений восстанавливается из баланса. Старые срезы совместимы.
    function capture(prev, day) {
        if (!prev) return;
        for (const owner of ['', ...keys(day)]) {
            if (owner ? !prev[owner] : !same(prev, day)) continue;
            const changes = {};
            for (const n of names) {
                const before = qty(prev, owner, n);
                const after = qty(day, owner, n);
                const [first, added] = meta(prev, owner)?.[n] || [before, 0];
                if (before !== after || added || first !== before)
                    changes[n] = [first, added + Math.max(0, after - before)];
            }
            if (Object.keys(changes).length) {
                if (owner) day[owner].flow = changes;
                else day[keys(day)[0]].totalFlow = changes;
            }
        }
    }

    function recipe(product) {
        const needs = {};
        function expand(name, amount) {
            if (PI_COMMODITIES[name][1] === 1) {
                needs[name] = (needs[name] || 0) + amount;
                return;
            }
            const r = PI_RECIPE_OF.get(name);
            for (const [ingredient, units] of r.in) expand(ingredient, amount * units / r.outQty);
        }
        expand(product, 1);
        return needs;
    }

    // Даты — календарные метки местного времени. UTC нужен только для арифметики дат.
    const shift = (key, days) => new Date(Date.parse(key) + days * 86400000).toISOString().slice(0, 10);
    const short = key => key.slice(8) + '.' + key.slice(5, 7);
    function history(hist, today, owner) {
        const start = new Date(today);
        const first = new Date(today);
        first.setUTCDate(1);
        first.setUTCMonth(first.getUTCMonth() - 2);
        const cap = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth()+1, 0)).getUTCDate();
        first.setUTCDate(Math.min(start.getUTCDate(), cap));
        const span = (start - first) / 86400000;
        const points = Array.from({length: span + 1}, (_, i) => {
            const day = hist[shift(today, -i)];
            if (!day || !(owner ? day[owner] : same(day, hist[today]))) return null;
            const moves = meta(day, owner);
            return Object.fromEntries(names.map(n => {
                const end = qty(day, owner, n);
                const [first, added] = moves?.[n] || [end, 0];
                return [n, {end, first, added}];
            }));
        });
        return Array.from({length: Math.ceil(span / 7)}, (_, w) => {
            const end = w * 7;
            const days = points.slice(end, end + 8).reverse();
            const rows = {};
            let count = 0;
            for (let i = 1; i < days.length; i++) {
                if (!days[i] || !days[i-1]) continue;
                count++;
                for (const n of names) {
                    const a = days[i-1][n].end;
                    const b = days[i][n];
                    const plus = Math.max(0, b.first - a) + b.added;
                    const r = rows[n] ||= {plus:0, minus:0};
                    r.plus += plus;
                    r.minus += plus + a - b.end;
                }
            }
            return {rows, count, length:days.length-1, label: short(shift(today, -end-days.length+2)) + ' – ' + short(shift(today, -end))};
        });
    }

    const fmt = x => Math.round(x).toLocaleString('ru-RU');
    const sign = x => (x > 0 ? '+' : '') + fmt(x);
    const tone = x => x > 0 ? 'wf-up' : x < 0 ? 'wf-down' : '';
    const delta = x => '<td class="' + tone(x) + '">' + sign(x) + '</td>';
    const option = (v, text) => '<option value="' + escapeHtml(v) + '">' + escapeHtml(text) + '</option>';

    // Один общий запас на колонию. Сначала полные круги всех доступных
    // фабрик, затем по одному циклу в порядке схем на карточке.
    function allocate(items, plants) {
        const left = {...items};
        const products = [...new Set(plants)].map(item=>({
            item, count:plants.filter(p=>p===item).length, needs:Object.entries(recipe(item)), output:0
        }));
        const capacity = needs => Math.min(...needs.map(([n,q])=>Math.floor((left[n]||0)/q)));
        const use = (p,k) => {
            p.output += k;
            for (const [n,q] of p.needs) left[n] -= k*q;
        };
        while (true) {
            const active = products.filter(p=>capacity(p.needs)>0);
            if (!active.length) break;
            const total = {};
            for (const p of active) for (const [n,q] of p.needs) total[n]=(total[n]||0)+q*p.count;
            const rounds = capacity(Object.entries(total));
            for (const p of active) use(p, rounds ? rounds*p.count : Math.min(p.count,capacity(p.needs)));
        }
        return {products,left};
    }

    const planKey=(name,planet)=>'evepi.wh.products.'+JSON.stringify([name,planet]);
    function readLocal(key) {
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    }

    function initialPlan(name,planet,plants) {
        const saved=readLocal(planKey(name,planet));
        if (saved?.active && saved.entries) return saved;
        const old=readLocal('evepi.wh.planet.'+JSON.stringify([name,planet]));
        const enabled=plants.filter(p=>!old?.disabled?.includes(p));
        const active=[...new Set(enabled)];
        const entries={};
        if (old?.items) {
            // Переносим общую загрузку один раз, сохраняя сумму каждого P1.
            const items=Object.fromEntries(names.map(n=>[n,Number(old.items[n]||0)]));
            const {products,left}=allocate(items,enabled);
            for (const p of products) {
                const values={};
                for (const [n,q] of p.needs) {
                    values[n]=old.items[n]===''?'':String(p.output*q+left[n]);
                    left[n]=0;
                }
                entries[p.item]={runs:old.runs,items:values};
            }
        } else {
            for (const item of active) {
                const previous=readLocal('evepi.wh.batch.'+JSON.stringify([name,planet,item]));
                if (previous?.items) entries[item]=previous;
            }
        }
        return {active,entries};
    }

    function sharedPlan(name,planet,plants) {
        const saved=readLocal(planKey(name,planet));
        if (saved?.shared) return saved;
        const {active,entries}=initialPlan(name,planet,plants);
        const filled=active.map(p=>entries[p]).filter(e=>e?.items && Object.values(e.items).some(v=>Number(v)>0));
        const rates=filled.map(e=>Number(e.dailyRuns??1));
        const mixed=new Set(rates).size>1;
        const items={};
        for (const e of filled) {
            for (const [n,v] of Object.entries(e.items)) {
                if (v!=='') items[n]=(items[n]||0)+Number(v)*(mixed?Number(e.dailyRuns??1):1);
            }
        }
        return {shared:true,active,items,dailyRuns:mixed?1:(rates[0]??1),mixed};
    }

    function planetForm(panel,name,planet,plants,refresh) {
        const plan=sharedPlan(name,planet,plants);
        const line=document.createElement('details');
        line.className='wf-line';
        line.innerHTML=`<summary></summary>
            <div class="wf-products"></div>
            <div class="wf-tools">
              <label class="wf-add">Добавить P4 на эту планету<select></select></label>
              <label>Загрузок в день<input type="number" min="0" max="1000" step="any"></label>
            </div>
            <section class="wf-load">
              <strong>Общая загрузка P1 на планету</strong>
              <p class="wf-note">Введите количество каждого ресурса один раз за одну загрузку. Пустое поле считается нулём.</p>
              <div class="wf-tools wf-materials"></div>
              <div class="wf-outputs"></div>
              <p class="wf-note wf-rule"></p>
            </section>
            <p class="wf-note wf-message"></p>`;
        panel.append(line);
        const list=line.querySelector('.wf-products');
        const add=line.querySelector('.wf-add select');
        const runs=line.querySelector('input');
        const grid=line.querySelector('.wf-materials');
        const outputs=line.querySelector('.wf-outputs');
        const warning=line.querySelector('.wf-message');
        if (plan.mixed) warning.textContent='У схем была разная частота. Их суточные объёмы объединены в одну загрузку в день. Проверьте количества P1.';
        runs.value=plan.dailyRuns;
        function save() {
            try { localStorage.setItem(planKey(name,planet),JSON.stringify(plan)); }
            catch { warning.textContent='Не удалось сохранить загрузку в браузере.'; }
        }
        function choices(select,current) {
            select.replaceChildren();
            if (!current) select.add(new Option('Выберите P4…',''));
            for (const item of PI_BY_LEVEL[4]) {
                if (item===current || !plan.active.includes(item)) select.add(new Option(item,item));
            }
            select.value=current||'';
        }
        function render() {
            list.replaceChildren();
            choices(add);
            add.parentElement.hidden=plan.active.length===PI_BY_LEVEL[4].length;
            line.querySelector('.wf-load').hidden=!plan.active.length;
            runs.parentElement.hidden=!plan.active.length;
            const factories=[];
            const required=new Set();
            plan.active.forEach((item,index)=>{
                const count=plants.filter(p=>p===item).length||1;
                factories.push(...Array(count).fill(item));
                Object.keys(recipe(item)).forEach(n=>required.add(n));
                const row=document.createElement('section');
                row.className='wf-product-row';
                row.innerHTML=`<div class="wf-tools">
                    <label>Продукция P4 · фабрик ${count}<select></select></label>
                    <button type="button" class="btn card-add wf-remove">Убрать из расчёта</button></div>`;
                list.append(row);
                const select=row.querySelector('select');
                choices(select,item);
                select.onchange=()=>{plan.active[index]=select.value;commit();};
                row.querySelector('.wf-remove').onclick=()=>{plan.active.splice(index,1);commit();};
            });
            line.querySelector('.wf-rule').textContent=plan.active.length>1?'Оценка выпуска по очереди, по одному циклу на фабрику в порядке списка. Если сырья для схемы не хватает, остальные продолжают работу. Для добавленной вручную схемы без данных EVE предполагается одна фабрика.':'';
            const fields=names.filter(n=>required.has(n));
            grid.innerHTML=fields.map(n=>'<label>'+escapeHtml(n)+'<input type="number" min="0" max="10000000000000" placeholder="0" step="any"><small></small></label>').join('');
            const inputs=[...grid.querySelectorAll('input')];
            inputs.forEach((v,i)=>v.value=plan.items[fields[i]]??'');
            function update(persist=false) {
                const good=runs.value!=='' && runs.checkValidity() && inputs.every(v=>v.checkValidity());
                const ready=good && plan.active.length>0 && (+runs.value===0 || inputs.some(v=>v.value!==''));
                const items=Object.fromEntries(inputs.map((v,i)=>[fields[i],Number(v.value)]));
                const {products,left}=allocate(good?items:{},factories);
                line.weekly=ready?Object.fromEntries(fields.map(n=>[n,items[n]*Number(runs.value)*7])):null;
                line.incomplete=!!plan.active.length && !ready;
                line.hasData=ready;
                inputs.forEach((v,i)=>v.nextElementSibling.textContent=ready?'Остаток '+fmt(left[fields[i]]):'');
                outputs.replaceChildren();
                const captions=[];
                for (const p of products) {
                    const daily=p.output*Number(runs.value);
                    const weekly=Math.floor(daily*7);
                    captions.push(p.item+' · '+(ready?daily.toLocaleString('ru-RU')+' шт./день · '+fmt(weekly)+' шт./нед.':good?'укажите P1':'проверьте ввод'));
                    if (!ready) continue;
                    const row=document.createElement('div');
                    const title=document.createElement('strong');
                    title.textContent=p.item+' · '+fmt(p.output)+' шт./загрузку · '+daily.toLocaleString('ru-RU')+' шт./день · '+fmt(weekly)+' шт./нед.';
                    row.append(title);
                    if (weekly>p.count*168) row.append(' · выше мощности фабрик');
                    if (!p.output && +runs.value) row.append(' · не хватает '+p.needs.filter(([n,q])=>left[n]<q).map(([n])=>n).join(', '));
                    if (weekly) {
                        const copy=document.createElement('button');
                        copy.type='button';
                        copy.className='btn card-add';
                        copy.textContent='Добавить такой же выпуск';
                        copy.onclick=()=>refresh(p.item,weekly);
                        row.append(copy);
                    }
                    outputs.append(row);
                }
                line.querySelector('summary').textContent=name+' · '+planet+' — '+(captions.join(' / ')||'Выберите P4');
                if (persist) {
                    if (good) {
                        plan.dailyRuns=runs.value;
                        inputs.forEach((v,i)=>plan.items[fields[i]]=v.value);
                        plan.mixed=false;
                        warning.textContent='';
                        save();
                    }
                    refresh();
                }
            }
            for (const el of [runs,...inputs]) el.oninput=()=>update(true);
            update();
        }
        function commit() { render();save();refresh(); }
        add.onchange=()=>{if (add.value) { plan.active.push(add.value);commit(); }};
        render();
        return line;
    }

    async function loadPlans(box) {
        const panel = box.querySelector('.wf-plans');
        if (!panel || panel.dataset.started) return;
        panel.dataset.started='1';
        const cards=[...document.querySelectorAll('#accounts .card[data-name]')];
        if (!cards.length) { panel.textContent='Для подстановки схем P4 нужны карточки персонажей.'; return; }
        panel.textContent='Проверяю колонии и схемы P4…';
        const pilots=new Map();
        for (const card of cards) {
            const name=card.dataset.name;
            if (!pilots.has(name)) pilots.set(name,new Map());
            const colonies=pilots.get(name);
            for (const row of card.querySelectorAll('.uv-colony')) {
                const {planet,prod}=row.dataset;
                if (!planet || !prod) continue;
                if (!colonies.has(planet)) colonies.set(planet,new Set());
                colonies.get(planet).add(prod);
            }
        }
        const plans=await Promise.all([...pilots].map(async ([name,colonies])=>{
            const stocks=await viewStockOf(name).catch(()=>null);
            return {name,colonies,stocks};
        }));
        if (!panel.isConnected) return;
        panel.replaceChildren();
        const product=box.querySelector('#wf-product');
        const refresh=(item,units)=>{
            if (item) {
                product.value=item;
                box.querySelector('#wf-units').value=units;
            }
            product.onchange();
        };
        const inventory=document.createElement('details');
        inventory.innerHTML='<summary>Добыча и производство по персонажам</summary><div class="st-scroll"><table><thead><tr><th>Персонаж</th><th>Планета</th><th>Добыча P0</th><th>Продукция P1–P4</th><th>Источник</th><th>Расчёт</th></tr></thead><tbody></tbody></table></div>';
        panel.append(inventory);
        const tbody=inventory.querySelector('tbody');
        for (const {name,colonies,stocks} of plans) {
            for (const planet of new Set([...colonies.keys(),...(stocks?.keys()||[])])) {
                const data=stocks?.get(planet);
                const listed=[...(colonies.get(planet)||[])];
                const made=[...(data?.made || listed)];
                const plants=data?.p4Plants || listed.filter(n=>PI_BY_LEVEL[4].includes(n));
                const row=tbody.insertRow();
                const raw=made.filter(n=>PI_BY_LEVEL[0].includes(n));
                const goods=made.filter(n=>!raw.includes(n)).map(n=>'P'+PI_COMMODITIES[n]?.[1]+' '+n);
                for (const text of [name,planet,raw.join(', ')||'—',goods.join(', ')||'—',data?'EVE':'План']) row.insertCell().textContent=text;
                let form;
                if (plants.length || readLocal(planKey(name,planet))?.active?.length) form=planetForm(panel,name,planet,plants,refresh);
                const button=document.createElement('button');
                button.type='button';
                button.className='btn card-add';
                button.textContent='Настроить P4';
                row.insertCell().append(button);
                button.onclick=()=>{
                    if (!form) form=planetForm(panel,name,planet,plants,refresh);
                    source.disabled=false;
                    source.value='recipe';
                    form.open=true;
                    form.scrollIntoView({block:'nearest'});
                    refresh();
                };
            }
        }
        const source=box.querySelector('#wf-source');
        source.disabled=!panel.querySelector('.wf-line');
        if (source.disabled) inventory.open=true;
        else source.value='recipe';
        const failed=plans.filter(p=>!p.stocks).map(p=>p.name);
        if (failed.length) panel.append(' Нет данных EVE, использованы карточки (одна фабрика на схему) · '+failed.join(', '));
        refresh();
    }


    function mount(box, {hist, today, saved}) {
        const day = hist[today];
        box.innerHTML = `
            <p class="wf-note">Раскройте планету, выберите один или несколько P4 и введите общую загрузку P1 на планету. Выход P4 рассчитывается по рецептам. По умолчанию одна загрузка в день. Расход за неделю равен объёму загрузки × загрузки в день × 7. Настройки хранятся в этом браузере.</p>
            <div class="wf-plans"></div>
            <div class="wf-tools">
              <label>Склад<select id="wf-owner">${option('', 'Все склады')}${keys(day).map(k => option(k, day[k].title)).join('')}</select></label>
              <label>Период<select id="wf-period"><option value="1">Последние 7 дней</option><option value="4">В среднем за 4 недели</option><option value="8">В среднем за 8 недель</option></select></label>
              <label>Расход для запаса в днях<select id="wf-source" disabled><option value="stock">По снижениям остатков</option><option value="recipe">По загрузкам всех планет</option></select></label>
              <label>Дополнительный P4<select id="wf-product">${option('', 'Без расширения')}${PI_BY_LEVEL[4].map(n=>option(n,n)).join('')}</select></label>
              <label><span id="wf-label">Шт. в неделю</span><input id="wf-units" type="number" min="0" max="1000000" step="1" value="168" disabled></label>
            </div>
            <div class="wf-result" aria-live="polite"></div>
            <p class="wf-note">Одна фабрика P4 при непрерывной работе выпускает 168 шт. за неделю. Расчёт от P1 по полной цепочке, без запасов P2 и P3 и проверки мощностей.</p>
            <details class="wf-history" open><summary>Изменения P1 за два месяца · по неделям, шт.</summary><div></div></details>
            <p class="wf-note">Приход и расход — наблюдаемые увеличения и уменьшения остатков. Перемещения, продажи и производство по отдельности не видны. Между замерами завоз и расход могут взаимно компенсироваться. Открывайте склад ежедневно, а в день завоза — до и после обновления данных EVE. История хранится в этом браузере.</p>
            ${saved ? '' : '<p class="wf-down">Не удалось сохранить историю в браузере. Текущий срез доступен до закрытия окна.</p>'}`;
        const get = key => box.querySelector('#wf-' + key);
        const owner = get('owner'), period = get('period'), product = get('product'), units = get('units');
        const result = box.querySelector('.wf-result');
        function draw() {
            const weeks = history(hist, today, owner.value);
            if (period.options.length === 3) weeks.forEach((week,i) => {
                if (i) period.add(new Option(week.label, 'w'+i));
            });
            const single = period.value.startsWith('w');
            const selected = single ? [weeks[Number(period.value.slice(1))]] : weeks.slice(0, Number(period.value));
            const full = selected.filter(w => w.count === 7);
            const used = full.length ? full : selected.filter(w => w.count);
            const coverage = used.reduce((sum,w)=>sum+w.count,0);
            const lines = [...box.querySelectorAll('.wf-line')];
            const model = get('source').value==='recipe';
            const configured = lines.length && lines.every(l=>!l.incomplete);
            const started = lines.some(l=>l.hasData);
            const forecast = model ? configured : full.length;
            const need = product.value ? recipe(product.value) : {};
            units.disabled = !product.value;
            const extra = product.value ? Number(units.value) : 0;
            const valid = !product.value || (units.value !== '' && units.checkValidity());
            const rows = names.map(n => {
                const stock = qty(day,owner.value,n);
                const avg = key => used.reduce((s,w)=>s+w.rows[n][key],0) / (full.length || 1);
                const plus = avg('plus'), minus = avg('minus'), net = plus-minus;
                const per = need[n] || 0;
                const planned = valid ? per * extra : 0;
                const current = lines.reduce((s,l)=>s+(l.weekly?.[n]||0),0);
                const burn = model ? current : minus;
                return {n, stock, plus, minus, net, per, planned, current, burn, balance:net-planned};
            });
            const required = rows.filter(r=>r.per);
            const limit = fn => required.map(r=>({name:r.n, max:Math.max(0,Math.floor(fn(r)/r.per))})).sort((a,b)=>a.max-b.max)[0];
            const stockOnly = limit(r=>r.stock);
            const recurring = limit(r=>r.net);
            const next = limit(r=>r.stock-r.burn);
            let advice = '';
            if (required.length) {
                advice = '<div class="wf-summary"><div>Из остатка сейчас<b>'+fmt(stockOnly.max)+' шт.</b>'+stockOnly.name+' · без текущих затрат</div>';
                if (forecast) advice += '<div>До завоза через 7 дней<b>'+fmt(next.max)+' шт.</b>'+next.name+' · сверх расхода</div>';
                if (full.length) advice += '<div>Без снижения запаса<b>'+fmt(recurring.max)+' шт./нед.</b>'+recurring.name+' · по прошлому балансу</div>';
                advice += '</div>';
                if (!valid) advice += '<p>Введите целое число от 0 до '+fmt(+units.max)+'.</p>';
                else if (forecast && extra) {
                    const gaps = rows.filter(r=>r.stock < r.burn+r.planned);
                    const deficit = required.filter(r=>r.balance<0);
                    const missing = (list,fn)=>list.map(r=>r.n+' −'+fmt(Math.ceil(fn(r)))).join(', ');
                    advice += gaps.length ? '<p class="wf-down">До завоза не хватит P1 · '+missing(gaps,r=>r.burn+r.planned-r.stock)+'</p>'
                        : '<p class="wf-up">Запаса P1 хватит на 7 дней с дополнительным выпуском.</p>';
                    if (full.length) advice += deficit.length ? '<p class="wf-down">Для стабильного выпуска дополнительно нужно в неделю · '+missing(deficit,r=>-r.balance)+'</p>'
                        : '<p class="wf-up">По недельному балансу завоз покрывает дополнительный выпуск.</p>';
                }
            }
            const caption = (single ? 'Темп за '+selected[0].label+' · остаток на сегодня · ' : '') + (full.length ? 'Полных недель для расчёта: '+full.length+' из '+selected.length+' · в среднем за неделю'
                : 'Сопоставимых дней: '+coverage+' из '+selected.reduce((sum,w)=>sum+w.length,0)+'. Показаны суммы за доступные дни. Для недельного баланса нужны 7 дней подряд с исходным остатком.');
            if (model && !configured) advice += '<p class="wf-down">Для общего прогноза заполните общую загрузку P1 каждой планеты или укажите 0 загрузок для неработающих.</p>';
            if (model && configured) {
                const first = rows.filter(r=>r.burn).sort((a,b)=>a.stock/a.burn-b.stock/b.burn)[0];
                if (first) advice = '<p>Первым закончится '+first.n+' · запас на '+(Math.floor(70*first.stock/first.burn)/10).toLocaleString('ru-RU')+' дн. при текущих загрузках без завоза.</p>'+advice;
            }
            const daysLeft = (stock, burn) => burn > 0 ? (stock*70 < burn && stock ? '&lt;0,1' : (Math.floor(stock*70/burn)/10).toLocaleString('ru-RU')) : '—';
            result.innerHTML = `<p class="wf-caption">P1 · ${caption}</p>${advice}
              <div class="st-scroll"><table class="stats-p1"><thead><tr><th>Ресурс P1</th><th>Остаток</th><th>Приход</th><th>Расход</th><th>Баланс</th><th>Загрузка P1/нед.${started&&!configured?'*':''}</th><th>Запас, дн.</th><th>На доп. P4</th><th>Баланс с P4</th><th>Запас с P4, дн.</th></tr></thead>
              <tbody>${rows.map(r=>`<tr class="${r.per?'wf-used':''}"><th scope="row">${r.n}</th><td>${fmt(r.stock)}</td>
                ${coverage ? '<td>'+fmt(r.plus)+'</td><td>'+fmt(r.minus)+'</td>'+delta(r.net) : '<td>—</td>'.repeat(3)}
                <td>${started?fmt(r.current):'—'}</td><td>${forecast?daysLeft(r.stock,r.burn):'—'}</td>
                <td>${r.per&&valid&&units.value?fmt(r.planned):'—'}</td>
                ${r.per&&valid&&full.length?delta(r.balance):'<td>—</td>'}<td>${r.per&&valid&&forecast?daysLeft(r.stock,r.burn+r.planned):'—'}</td></tr>`).join('')}</tbody></table></div>
              <p class="wf-note">${started&&!configured?'* Сумма только по заполненным планетам. ':''}Баланс с P4 — наблюдаемый баланс за вычетом только дополнительного выпуска. Запас в днях при равномерном расходе без завоза. Прочерк — нет расхода или данных. Цветом выделены ресурсы выбранного рецепта.</p>`;
            box.querySelector('.wf-history div').innerHTML = `<div class="st-scroll"><table class="stats-p1"><thead><tr><th>Ресурс P1</th>${weeks.map(w=>'<th>'+w.label+'<br>'+w.count+'/'+w.length+' дн.</th>').join('')}</tr></thead>
              <tbody>${names.map(n=>'<tr><th scope="row">'+n+'</th>'+weeks.map(w=>w.count ? delta(w.rows[n].plus-w.rows[n].minus):'<td>—</td>').join('')+'</tr>').join('')}</tbody></table></div>
              <p class="wf-note">Слева последняя неделя. Сравниваются только соседние дни с одинаковым набором складов. Неполные недели исключены из прогноза.</p>`;
        }
        for (const control of [owner,period,product,get('source')]) control.onchange = draw;
        units.oninput = draw;
        draw();
    }
    return {capture, history, recipe, allocate, mount, loadPlans};
})();
