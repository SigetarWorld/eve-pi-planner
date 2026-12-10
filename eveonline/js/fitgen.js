/* Вкладка «Фиты» → «Генератор»: собирает фит под задачу (заработок / бой)
   и проверяет его точным расчётом (js/dogma.js): ЦПУ/реактор, урон, танк,
   накопитель, скорость, копка. Корабль — свой или подбор из проверенных
   вариантов, на которых персонаж может летать. */
(function () {
    'use strict';
    const root = document.getElementById('fits');
    if (!root || !window.evepiDogma) return;
    const D = window.evepiDogma;
    const ESI = 'https://esi.evetech.net/latest';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } };
    const fmt = (v, d = 0) => Number(v || 0).toLocaleString('ru-RU', { maximumFractionDigits: d });

    /* ---------- справочники ---------- */
    const DMG = ['ЭМ', 'Терм', 'Кин', 'Взрыв'];
    const DMG_ATTR = [114, 118, 117, 116];
    const RES = { shield: [271, 274, 273, 272], armor: [267, 270, 269, 268], hull: [113, 110, 109, 111] };
    // фракции: какой урон наносят (доли ЭМ/Терм/Кин/Взрыв) и чем их бить (лучшее первым)
    const FACTIONS = {
        guristas: { n: 'Гуристас', deal: [0, 0.2, 0.8, 0], hit: [2, 1] },
        serpentis: { n: 'Серпентис', deal: [0, 0.45, 0.55, 0], hit: [1, 2] },
        angels: { n: 'Ангелы', deal: [0.05, 0.05, 0.3, 0.6], hit: [3, 2] },
        sansha: { n: 'Санша', deal: [0.55, 0.45, 0, 0], hit: [0, 1] },
        blood: { n: 'Кровавые рейдеры', deal: [0.5, 0.5, 0, 0], hit: [0, 1] },
        drones: { n: 'Дроны-изгои', deal: [0.1, 0.1, 0.4, 0.4], hit: [0, 1] },
        amarr: { n: 'Амарр (миссии)', deal: [0.55, 0.45, 0, 0], hit: [0, 1] },
        caldari: { n: 'Калдари (миссии)', deal: [0, 0.45, 0.55, 0], hit: [2, 1] },
        gallente: { n: 'Галленте (миссии)', deal: [0, 0.45, 0.55, 0], hit: [1, 2] },
        minmatar: { n: 'Минматар (миссии)', deal: [0.05, 0.05, 0.3, 0.6], hit: [3, 2] },
        mercs: { n: 'Наёмники (миссии)', deal: [0, 0.45, 0.55, 0], hit: [2, 1] },
    };
    // регион → пираты в аномалиях (по известной карте; можно поменять вручную)
    const REGION_RATS = {
        guristas: ['Branch', 'Deklein', 'Fade', 'Pure Blind', 'Tenal', 'Tribute', 'Vale of the Silent', 'Venal', 'Geminate', 'The Forge', 'Lonetrek', 'The Citadel', 'Black Rise'],
        serpentis: ['Fountain', 'Cloud Ring', 'Outer Ring', 'Syndicate', 'Solitude', 'Essence', 'Everyshore', 'Sinq Laison', 'Verge Vendor', 'Placid'],
        angels: ['Curse', 'Scalding Pass', 'Wicked Creek', 'Great Wildlands', 'Cache', 'Detorid', 'Insmother', 'Immensea', 'Heimatar', 'Metropolis', 'Molden Heath'],
        sansha: ['Catch', 'Esoteria', 'Feythabolis', 'Impass', 'Omist', 'Paragon Soul', 'Stain', 'Tenerifis', 'Providence', 'Genesis'],
        blood: ['Delve', 'Period Basis', 'Querious', 'Domain', 'Kador', 'Kor-Azor', 'Tash-Murkon', 'Khanid', 'Aridia', 'Devoid', 'The Bleak Lands', 'Derelik'],
        drones: ['Cobalt Edge', 'Etherium Reach', 'Malpais', 'Oasis', 'Outer Passage', 'Perrigen Falls', 'The Kalevala Expanse', 'The Spire'],
    };
    const SIZE = ['', 'Small', 'Medium', 'Large'];
    const SZ = ['', 'S', 'M', 'L'];
    // оружие: навык → семейство и размер
    const WEAPON_SKILLS = {
        'Small Hybrid Turret': ['hybrid', 1], 'Medium Hybrid Turret': ['hybrid', 2], 'Large Hybrid Turret': ['hybrid', 3],
        'Small Projectile Turret': ['projectile', 1], 'Medium Projectile Turret': ['projectile', 2], 'Large Projectile Turret': ['projectile', 3],
        'Small Energy Turret': ['energy', 1], 'Medium Energy Turret': ['energy', 2], 'Large Energy Turret': ['energy', 3],
        'Light Missiles': ['missile', 1], Rockets: ['missile', 1], 'Heavy Missiles': ['missile', 2], 'Heavy Assault Missiles': ['missile', 2],
        'Cruise Missiles': ['missile', 3], Torpedoes: ['missile', 3], 'Missile Launcher Operation': ['missile', 0],
        Drones: ['drone', 0], 'Light Drone Operation': ['drone', 0], 'Medium Drone Operation': ['drone', 0], 'Heavy Drone Operation': ['drone', 0], 'Drone Interfacing': ['drone', 0],
    };
    const TURRETS = {
        hybrid: { short: [, ['Light Neutron Blaster II', 'Light Ion Blaster II', 'Light Electron Blaster II'], ['Heavy Neutron Blaster II', 'Heavy Ion Blaster II', 'Heavy Electron Blaster II'], ['Neutron Blaster Cannon II', 'Ion Blaster Cannon II', 'Electron Blaster Cannon II']],
            long: [, ['150mm Railgun II', '125mm Railgun II'], ['250mm Railgun II', '200mm Railgun II'], ['425mm Railgun II', '350mm Railgun II']],
            ammo: (d, s) => [`Caldari Navy Antimatter Charge ${SZ[s]}`, `Antimatter Charge ${SZ[s]}`], dmg: [2, 1], mod: 'Magnetic Field Stabilizer II', rig: 'Hybrid Collision Accelerator I' },
        projectile: { short: [, ['200mm AutoCannon II', '150mm Light AutoCannon II', '125mm Gatling AutoCannon II'], ['425mm AutoCannon II', '220mm Vulcan AutoCannon II', 'Dual 180mm AutoCannon II'], ['800mm Repeating Cannon II', 'Dual 425mm AutoCannon II', 'Dual 650mm Repeating Cannon II']],
            long: [, ['280mm Howitzer Artillery II', '250mm Light Artillery Cannon II'], ['720mm Howitzer Artillery II', '650mm Artillery Cannon II'], ['1400mm Howitzer Artillery II', '1200mm Artillery Cannon II']],
            ammo: (d, s) => [[`Republic Fleet EMP ${SZ[s]}`, `EMP ${SZ[s]}`], [`Republic Fleet Phased Plasma ${SZ[s]}`, `Phased Plasma ${SZ[s]}`], [`Republic Fleet Titanium Sabot ${SZ[s]}`, `Titanium Sabot ${SZ[s]}`], [`Republic Fleet Fusion ${SZ[s]}`, `Fusion ${SZ[s]}`]][d],
            dmg: [3, 0, 1, 2], mod: 'Gyrostabilizer II', rig: 'Projectile Collision Accelerator I' },
        energy: { short: [, ['Small Focused Pulse Laser II', 'Dual Light Pulse Laser II', 'Gatling Pulse Laser II'], ['Heavy Pulse Laser II', 'Focused Medium Pulse Laser II'], ['Mega Pulse Laser II', 'Dual Heavy Pulse Laser II']],
            long: [, ['Small Focused Beam Laser II', 'Dual Light Beam Laser II'], ['Heavy Beam Laser II', 'Focused Medium Beam Laser II'], ['Tachyon Beam Laser II', 'Mega Beam Laser II']],
            ammo: (d, s) => [`Imperial Navy Multifrequency ${SZ[s]}`, `Multifrequency ${SZ[s]}`], dmg: [0, 1], mod: 'Heat Sink II', rig: 'Energy Collision Accelerator I' },
    };
    const MISSILE_NAME = ['Mjolnir', 'Inferno', 'Scourge', 'Nova'];
    const MISSILES = {   // [launcher, ammo-suffix] по размеру: long / short
        long: [, ['Light Missile Launcher II', 'Light Missile'], ['Heavy Missile Launcher II', 'Heavy Missile'], ['Cruise Missile Launcher II', 'Cruise Missile']],
        short: [, ['Rocket Launcher II', 'Rocket'], ['Heavy Assault Missile Launcher II', 'Heavy Assault Missile'], ['Torpedo Launcher II', 'Torpedo']],
    };
    const DRONES = [['Acolyte II', 'Hornet II', 'Hobgoblin II', 'Warrior II'], ['Infiltrator II', 'Vespa II', 'Hammerhead II', 'Valkyrie II'], ['Praetor II', 'Wasp II', 'Ogre II', 'Berserker II']];
    const DRONE_DMG = [0, 2, 1, 3];   // ЭМ, Кин, Терм, Взрыв — порядок в DRONES[i] → индекс урона
    const SHIPS = {
        ded3: ['Jackdaw', 'Hecate', 'Svipul', 'Confessor', 'Garmur', 'Worm', 'Caldari Navy Hookbill', 'Federation Navy Comet', 'Algos', 'Corax', 'Kestrel', 'Tristan', 'Catalyst'],
        ded4: ['Gila', 'Ishtar', 'Cerberus', 'Orthrus', 'Caracal Navy Issue', 'Vexor Navy Issue', 'Caracal', 'Vexor', 'Jackdaw', 'Algos'],
        ded5: ['Tengu', 'Legion', 'Gila', 'Ishtar', 'Cerberus', 'Orthrus', 'Caracal Navy Issue', 'Vexor Navy Issue', 'Caracal', 'Vexor'],
        ded6: ['Tengu', 'Gila', 'Ishtar', 'Drake Navy Issue', 'Gnosis', 'Myrmidon', 'Drake', 'Cerberus', 'Vexor Navy Issue', 'Caracal'],
        haul: ['Deluge', 'Viator', 'Prowler', 'Crane', 'Prorator', 'Squall', 'Epithal', 'Iteron Mark V', 'Badger', 'Wreathe', 'Tayra', 'Bestower'],
        anom: ['Rattlesnake', 'Gila', 'Ishtar', 'Tengu', 'Dominix', 'Raven', 'Drake Navy Issue', 'Myrmidon', 'Gnosis', 'Drake', 'Vexor Navy Issue', 'Vexor', 'Caracal', 'Algos', 'Tristan', 'Kestrel'],
        mission: ['Paladin', 'Golem', 'Vargur', 'Kronos', 'Rattlesnake', 'Raven Navy Issue', 'Dominix', 'Raven', 'Gila', 'Ishtar', 'Drake', 'Myrmidon', 'Vexor', 'Caracal', 'Algos', 'Tristan'],
        ore: ['Hulk', 'Covetor', 'Retriever', 'Skiff', 'Procurer', 'Prospect', 'Venture'],
        ice: ['Mackinaw', 'Retriever', 'Skiff', 'Procurer', 'Covetor', 'Hulk'],
        gas: ['Prospect', 'Venture'],
        explore: ['Astero', 'Buzzard', 'Anathema', 'Helios', 'Cheetah', 'Stratios', 'Heron', 'Magnate', 'Imicus', 'Probe'],
        frig: ['Federation Navy Comet', 'Tristan', 'Atron', 'Incursus', 'Rifter', 'Slasher', 'Merlin', 'Punisher', 'Algos', 'Catalyst'],
        cruiser: ['Vexor Navy Issue', 'Thorax', 'Vexor', 'Rupture', 'Stabber', 'Omen', 'Caracal', 'Myrmidon', 'Brutix', 'Hurricane'],
        big: ['Myrmidon', 'Brutix', 'Hurricane', 'Harbinger', 'Drake', 'Megathron', 'Dominix', 'Tempest', 'Raven', 'Armageddon'],
        kite: ['Caracal', 'Cormorant', 'Caldari Navy Hookbill', 'Kestrel', 'Stabber', 'Talwar', 'Corax', 'Drake', 'Cerberus', 'Orthrus'],
        fleet: ['Ferox', 'Drake', 'Caracal', 'Hurricane', 'Harbinger', 'Brutix', 'Moa', 'Maller', 'Thorax', 'Rupture'],
    };
    const WANT = [600, 1281, 38, 212, 352, 64, 51, 114, 116, 117, 118, 6, 73, 68, 84, 77, 1272, 20, 567, 796, 554, 479, 482, 55, 263, 265, 9,
        271, 272, 273, 274, 267, 268, 269, 270, 109, 110, 111, 113, 37, 4, 70, 552, 54, 158, 281, 283, 1271, 1153, 1132];

    /* ---------- данные: имена → id, навыки ---------- */
    const IDS_KEY = 'evepi.genIds';
    const ids = load(IDS_KEY, {});
    async function resolve(names) {
        const need = [...new Set(names)].filter((n) => n && !(n in ids));
        for (let i = 0; i < need.length; i += 400) {
            const part = need.slice(i, i + 400);
            try {
                const r = await fetch(`${ESI}/universe/ids/?datasource=tranquility&language=en`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) });
                const j = r.ok ? await r.json() : {};
                const m = new Map([...(j.inventory_types || []), ...(j.systems || [])].map((t) => [t.name.toLowerCase(), t.id]));
                part.forEach((n) => { ids[n] = m.get(n.toLowerCase()) || 0; });
            } catch (e) { /* */ }
        }
        store(IDS_KEY, ids);
    }
    const idOf = (n) => ids[n] || 0;
    const REQ = [[182, 277], [183, 278], [184, 279], [1285, 1286], [1289, 1287], [1290, 1288]];
    async function canUse(typeId, skills) {
        const t = typeId && await D.typeOf(typeId);
        if (!t) return false;
        return REQ.every(([s, l]) => !t.a[s] || (skills.get(t.a[s]) || 0) >= (t.a[l] || 1));
    }
    let allV = null;
    async function allSkillsV() {
        if (allV) return allV;
        let list = load('evepi.allSkills', null);
        if (!list) {
            const cat = await fetch(`${ESI}/universe/categories/16/?datasource=tranquility`).then((r) => r.json());
            const groups = await Promise.all(cat.groups.map((g) => fetch(`${ESI}/universe/groups/${g}/?datasource=tranquility`).then((r) => r.json()).catch(() => ({ types: [] }))));
            list = groups.filter((g) => g.published !== false).flatMap((g) => g.types || []);
            store('evepi.allSkills', list);
        }
        allV = new Map(list.map((id) => [id, 5]));
        return allV;
    }
    async function charSkills(cid) {
        const sk = await eveFetchJson(`${ESI}/characters/${cid}/skills/?datasource=tranquility`, {}, Number(cid));
        let imp = [];
        try { imp = await eveFetchJson(`${ESI}/characters/${cid}/implants/?datasource=tranquility`, {}, Number(cid)); } catch (e) { /* без имплантов */ }
        return { skills: new Map((sk.skills || []).map((s) => [s.skill_id, s.trained_skill_level])), implants: Array.isArray(imp) ? imp : [] };
    }

    /* ---------- разбор корабля ---------- */
    const CAN_GROUP = [1298, 1299, 1300, 1301, 1872, 1879, 1880, 1881, 2065, 2396, 2476, 2477, 2478, 2479, 2480, 2481, 2482, 2483, 2484, 2485];
    const CAN_TYPE = [1302, 1303, 1304, 1305, 1944, 2103, 2463, 2486, 2487, 2488];
    const SLOT_EFF = { 11: 'low', 13: 'mid', 12: 'high', 2663: 'rig', 3772: 'sub' };
    async function slotOf(typeId) { const t = await D.typeOf(typeId); if (!t) return null; for (const e of t.e) if (SLOT_EFF[e]) return SLOT_EFF[e]; return null; }
    let skillName = null;   // id навыка → английское имя (для бонусов корпуса)
    const SK = {};
    async function shipInfo(shipId) {
        const t = await D.typeOf(shipId);
        if (!t) return null;
        if (!skillName) {
            const names = Object.keys(WEAPON_SKILLS).concat(['Shield Operation', 'Shield Management', 'Armor Rigging']);
            const extra = { ab: 'Afterburner', mwd: 'High Speed Maneuvering', shieldOp: 'Shield Operation', repair: 'Repair Systems', jam: 'Propulsion Jamming', cloak: 'Cloaking' };
            await resolve(names.concat(Object.values(extra)));
            skillName = new Map(names.map((n) => [idOf(n), n]));
            Object.entries(extra).forEach(([k, n]) => { SK[k] = idOf(n); });
        }
        const bonusSkills = new Set(); let shieldB = 0; let armorB = 0;
        const bonus = {};   // к чему у корпуса есть бонусы — по ним подбираются модули
        for (const eid of t.e) {
            const e = await D.effectOf(eid);
            (e && e.m || []).forEach((m) => {
                if (m.s in t.a && !t.a[m.s]) return;   // бонус со значением 0 — не бонус (например, дроны у Deluge)
                if (m.sk && skillName.has(m.sk)) bonusSkills.add(skillName.get(m.sk));
                if ([271, 272, 273, 274, 263, 68, 479].includes(m.t)) shieldB++;
                if ([267, 268, 269, 270, 265, 84].includes(m.t)) armorB++;
                if (m.t === 20 && m.sk === SK.ab) bonus.ab = true;
                if (m.t === 20 && m.sk === SK.mwd) bonus.mwd = true;
                if ((m.t === 68 || m.t === 73) && m.sk === SK.shieldOp) bonus.shieldRep = true;
                if ((m.t === 84 || m.t === 73) && m.sk === SK.repair) bonus.armorRep = true;
                if (m.t === 97) bonus.neut = true;
                if (m.sk === SK.jam || m.t === 103) bonus.tackle = true;
                if (m.sk === SK.cloak) bonus.cloak = true;
                if (m.t === 600 || m.t === 38) bonus.haul = true;
            });
        }
        const a = t.a;
        const weapons = [...bonusSkills].map((n) => WEAPON_SKILLS[n]).filter(Boolean);
        const rig = a[1547] || 1;
        const turrets = a[102] || 0; const launchers = a[101] || 0;
        let fam = weapons.find((w) => w[0] !== 'drone' && (w[0] === 'missile' ? launchers : turrets));
        const droneBoat = (a[1271] || 0) > 0 && (weapons.some((w) => w[0] === 'drone') || (!fam && (a[1271] || 0) >= 50));
        if (!fam && !droneBoat) {
            const rs = a[182];   // расовый навык корабля: Амарр — лазеры, Минматар — снарядные
            const race = [3331, 3335, 3339].includes(rs) ? 'energy' : [3329, 3333, 3337].includes(rs) ? 'projectile' : null;
            fam = launchers > turrets ? ['missile', rig] : turrets ? [race || 'hybrid', rig] : null;
        }
        if (fam && !fam[1]) fam = [fam[0], rig];
        const tank = shieldB > armorB ? 'shield' : armorB > shieldB ? 'armor' : (a[13] || 0) >= (a[12] || 0) ? 'shield' : 'armor';
        return { t, a, name: t.n, rig, hi: a[14] || 0, mid: a[13] || 0, low: a[12] || 0, rigs: a[1137] || 0, calib: a[1132] || 0,
            turrets, launchers, fam, droneBoat, bay: a[283] || 0, bw: a[1271] || 0, tank, bonus };
    }

    /* ---------- план фита ---------- */
    function buildPlan(si, task) {
        const S = SIZE[Math.min(3, si.rig)]; const r = Math.min(3, si.rig);
        const dmgHit = task.hit;          // чем бить, лучшее первым
        const dmgTake = task.take;        // какой урон получаем (индексы по убыванию)
        const P = { high: [], mid: [], low: [], rig: [], drones: [], cargo: [] };
        const add = (slot, alts, prio = 0, extra = {}) => P[slot].push(Object.assign({ alts: [].concat(alts), prio }, extra));
        // оружие
        const fam = si.fam;
        const range = task.range;    // 'short' | 'long'
        const combat = ['anom', 'mission', 'expedition', 'pvp'].includes(task.kind);
        if (combat && fam && fam[0] !== 'drone') {
            const n = fam[0] === 'missile' ? si.launchers : si.turrets;
            const count = Math.min(n, si.hi);
            let alts; let ammo; let dmgMod; let rigName;
            if (fam[0] === 'missile') {
                const [l, suf] = MISSILES[range][fam[1]] || MISSILES.long[fam[1]];
                const alt = MISSILES[range === 'short' ? 'long' : 'short'][fam[1]];
                alts = [l, l.replace(/ II$/, ' I'), alt[0], alt[0].replace(/ II$/, ' I')];
                ammo = (lname) => { const sfx = lname === alt[0] || lname === alt[0].replace(/ II$/, ' I') ? alt[1] : suf; return dmgHit.flatMap((d) => [`Caldari Navy ${MISSILE_NAME[d]} ${sfx}`, `${MISSILE_NAME[d]} ${sfx}`]); };
                dmgMod = 'Ballistic Control System II'; rigName = 'Warhead Calefaction Catalyst I';
            } else {
                const T = TURRETS[fam[0]];
                const main = T[range][fam[1]] || []; const other = T[range === 'short' ? 'long' : 'short'][fam[1]] || [];
                alts = [...main, ...main.map((x) => x.replace(/ II$/, ' I')), ...other, ...other.map((x) => x.replace(/ II$/, ' I'))];
                const best = dmgHit.find((d) => T.dmg.includes(d));
                ammo = () => [].concat(T.ammo(best != null ? best : T.dmg[0], fam[1]));
                dmgMod = T.mod; rigName = T.rig;
            }
            for (let i = 0; i < count; i++) add('high', alts, 0, { weapon: true, ammo });
            P.dmgMod = dmgMod; P.dmgRig = `${S} ${rigName}`;
        }
        if ((combat && (si.droneBoat || si.bw >= 25)) || (task.kind === 'explore' && si.droneBoat)) {
            const top = si.bw >= 125 && si.bay >= 125 ? 2 : si.bw >= 50 && si.bay >= 50 ? 1 : 0;
            const opts = [];
            for (let size = top; size >= 0; size--) {
                const per = [5, 10, 25][size];
                const n = Math.min(5, Math.floor(si.bw / per), Math.floor(si.bay / per));
                if (n <= 0) continue;
                // сначала нужный тип урона, потом остальные
                [...task.hit, 0, 1, 2, 3].forEach((d) => { const name = DRONES[size][DRONE_DMG.indexOf(d)]; opts.push({ name, qty: n }, { name: name.replace(/ II$/, ' I'), qty: n }); });
            }
            if (opts.length) P.drones.push({ opts });
            if (si.droneBoat) { P.dmgMod = P.dmgMod && !fam ? P.dmgMod : 'Drone Damage Amplifier II'; if (!fam || fam[0] === 'drone') P.dmgRig = null; }
        }
        const B = si.bonus || {};
        const propKind = B.ab ? 'ab' : B.mwd ? 'mwd' : task.prop;   // бонус корпуса к ускорителю важнее задачи
        const prop = propKind === 'mwd' ? [`${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive II`, `${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive I`]
            : [`${['', '1MN', '10MN', '100MN'][r]} Afterburner II`, `${['', '1MN', '10MN', '100MN'][r]} Afterburner I`];
        const shield = si.tank === 'shield';
        const hardS = ['EM Shield Hardener II', 'Thermal Shield Hardener II', 'Kinetic Shield Hardener II', 'Explosive Shield Hardener II'];
        const ampS = ['EM Shield Amplifier II', 'Thermal Shield Amplifier II', 'Kinetic Shield Amplifier II', 'Explosive Shield Amplifier II'];
        const hardA = ['EM Armor Hardener II', 'Thermal Armor Hardener II', 'Kinetic Armor Hardener II', 'Explosive Armor Hardener II'];
        const rigS = ['EM Shield Reinforcer I', 'Thermal Shield Reinforcer I', 'Kinetic Shield Reinforcer I', 'Explosive Shield Reinforcer I'];
        const rigA = ['EM Armor Reinforcer I', 'Thermal Armor Reinforcer I', 'Kinetic Armor Reinforcer I', 'Explosive Armor Reinforcer I'];
        const booster = [, ['Medium Shield Booster II', 'Small Shield Booster II'], ['Large Shield Booster II', 'Medium Shield Booster II'], ['X-Large Shield Booster II', 'Large Shield Booster II']][r];
        const extender = [, ['Medium Shield Extender II', 'Small Shield Extender II'], ['Large Shield Extender II', 'Medium Shield Extender II'], ['Large Shield Extender II']][r];
        const repper = [, ['Small Armor Repairer II', 'Small Armor Repairer I'], ['Medium Armor Repairer II', 'Medium Armor Repairer I'], ['Large Armor Repairer II', 'Large Armor Repairer I']][r];
        const plate = [, ['400mm Steel Plates II', '200mm Steel Plates II'], ['1600mm Steel Plates II', '800mm Steel Plates II'], ['1600mm Steel Plates II']][r];
        const tankHi = (list, d, alt) => [list[d], alt ? alt[d] : null, list[d].replace(/ II$/, ' I')].filter(Boolean);
        const k = task.kind;
        if (k === 'mine') {
            const tool = task.mine === 'ice' ? ['Ice Harvester II', 'Ice Harvester I'] : task.mine === 'gas' ? ['Gas Cloud Harvester II', 'Gas Cloud Harvester I'] : si.rig >= 2 ? ['Modulated Strip Miner II', 'Strip Miner I'] : ['Miner II', 'Miner I'];
            for (let i = 0; i < si.hi; i++) add('high', tool, 0, { tool: true });
            for (let i = 0; i < si.mid; i++) add('mid', i % 2 ? ['Multispectrum Shield Hardener II', 'EM Shield Hardener II'] : extender, 3);
            const up = task.mine === 'ice' ? ['Ice Harvester Upgrade II', 'Ice Harvester Upgrade I'] : task.mine === 'gas' ? ['Damage Control II'] : ['Mining Laser Upgrade II', 'Mining Laser Upgrade I'];
            for (let i = 0; i < si.low; i++) add('low', up, 2);
            for (let i = 0; i < si.rigs; i++) add('rig', [`${S} Core Defense Field Extender I`], 1);
            return P;
        }
        if (k === 'haul') {
            // перевозка: маскировка, нуллификатор, танк и манёвренность; оружие — только если у корпуса бонус к нему
            add('high', B.cloak ? ['Covert Ops Cloaking Device II', 'Prototype Cloaking Device I'] : ['Prototype Cloaking Device I'], 0);
            add('high', ['Interdiction Nullifier II', 'Interdiction Nullifier I'], 2);
            if (fam && fam[0] === 'missile' && si.launchers) {
                const n = Math.min(si.launchers, si.hi - 2);
                const alts = ['Rapid Light Missile Launcher II', 'Rapid Light Missile Launcher I', 'Light Missile Launcher II', 'Light Missile Launcher I'];
                const ammo = () => dmgHit.flatMap((d) => [`Caldari Navy ${MISSILE_NAME[d]} Light Missile`, `${MISSILE_NAME[d]} Light Missile`]);
                for (let i = 0; i < n; i++) add('high', alts, 6, { weapon: true, ammo });
            }
            if (!B.cloak) add('mid', [`${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive II`, `${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive I`], 0);
            const ext = r >= 2 ? ['Large Shield Extender II', 'Medium Shield Extender II'] : ['Medium Shield Extender II', 'Small Shield Extender II'];
            if (P.mid.length < si.mid) add('mid', ext, 1);
            const hard = ['EM Shield Hardener II', 'Multispectrum Shield Hardener II', 'Thermal Shield Hardener II', 'Kinetic Shield Hardener II'];
            let hi2 = 0;
            while (P.mid.length < si.mid) { add('mid', [hard[hi2 % hard.length], hard[hi2 % hard.length].replace(/ II$/, ' I')], 3); hi2++; }
            const cargo = task.haul === 'cargo';
            if (!cargo) { add('low', ['Damage Control II', 'Damage Control I'], 1); if (P.low.length < si.low) add('low', ['Warp Core Stabilizer II', 'Warp Core Stabilizer I'], 2); }
            while (P.low.length < si.low) add('low', cargo ? ['Expanded Cargohold II', 'Expanded Cargohold I'] : ['Inertial Stabilizers II', 'Inertial Stabilizers I'], 4);
            for (let i = 0; i < si.rigs; i++) add('rig', [cargo ? `${S} Cargohold Optimization I` : `${S} Low Friction Nozzle Joints I`], 2);
            return P;
        }
        if (k === 'explore') {
            add('high', ['Core Probe Launcher I', 'Expanded Probe Launcher I'], 0);
            add('high', ['Covert Ops Cloaking Device II', 'Prototype Cloaking Device I'], 1);
            const analyzers = task.explore === 'relic' ? [['Relic Analyzer II', 'Relic Analyzer I']] : task.explore === 'data' ? [['Data Analyzer II', 'Data Analyzer I']] : [['Data Analyzer II', 'Data Analyzer I'], ['Relic Analyzer II', 'Relic Analyzer I']];
            analyzers.forEach((a) => add('mid', a, 0));
            add('mid', ['Scan Rangefinding Array II', 'Scan Rangefinding Array I'], 3);
            add('mid', [`${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive II`, `${['', '1MN', '10MN', '100MN'][r]} Afterburner II`], 2);
            add('mid', ['Cargo Scanner II', 'Cargo Scanner I'], 6);
            add('low', ['Nanofiber Internal Structure II', 'Nanofiber Internal Structure I'], 4);
            add('low', ['Inertial Stabilizers II', 'Inertial Stabilizers I'], 5);
            add('rig', [`${S} Gravity Capacitor Upgrade I`], 2);
            add('rig', [task.explore === 'relic' ? `${S} Emission Scope Sharpener I` : `${S} Memetic Algorithm Bank I`], 2);
            add('rig', [task.explore === 'relic' ? `${S} Memetic Algorithm Bank I` : `${S} Emission Scope Sharpener I`], 3);
            P.cargo.push({ name: 'Sisters Core Scanner Probe', qty: 8 }, { name: 'Core Scanner Probe I', qty: 8 });
            return P;
        }
        // бой (NPC или игроки)
        const pvp = k === 'pvp';
        const active = !pvp || task.role === 'solo' || task.role === 'brawl' || (shield ? B.shieldRep : B.armorRep);
        const midsFree = () => si.mid - P.mid.length;
        add('mid', prop, pvp ? 0 : 4);
        if (pvp && task.role !== 'fleet') add('mid', task.role === 'kite' ? ['Warp Disruptor II', 'Warp Disruptor I'] : ['Warp Scrambler II', 'Warp Scrambler I'], 1);
        if (pvp && (task.role === 'solo' || task.role === 'brawl' || B.tackle) && si.mid >= 4) add('mid', ['Stasis Webifier II', 'Stasis Webifier I'], 2);
        const lowDmg = P.dmgMod ? Math.min(si.tank === 'armor' ? 2 : 3, si.low) : 0;
        if (shield) {
            if (active) { add('mid', booster, 0); if (midsFree() > 2) add('mid', ['Shield Boost Amplifier II', 'Shield Boost Amplifier I'], 3); }
            else { add('mid', extender, 0); if (midsFree() > 2) add('mid', extender, 2); }
            const hard2 = dmgTake.slice(0, 2);
            hard2.forEach((d) => { if (midsFree() > 0) add('mid', tankHi(hardS, d, ampS), 3); });
            while (midsFree() > 0) add('mid', pvp ? ['Multispectrum Shield Hardener II', 'Multispectrum Shield Hardener I'] : ['Cap Recharger II', 'Cap Recharger I'], 5);
            if (pvp) add('low', ['Damage Control II', 'Damage Control I'], 1);
            for (let i = 0; i < lowDmg && P.low.length < si.low; i++) add('low', [P.dmgMod, P.dmgMod.replace(/ II$/, ' I')], 2);
            while (P.low.length < si.low) add('low', task.role === 'kite' ? ['Nanofiber Internal Structure II'] : ['Power Diagnostic System II', 'Power Diagnostic System I'], 6);
            const rigs = active ? [`${S} Core Defense Operational Solidifier I`, `${S} ${rigS[dmgTake[0]]}`, `${S} ${rigS[dmgTake[1]]}`] : [`${S} Core Defense Field Extender I`, `${S} Core Defense Field Extender I`, `${S} Core Defense Field Extender I`];
            rigs.slice(0, si.rigs).forEach((x, i) => add('rig', [x], 2 + i));
        } else {
            if (active) add('low', repper, 0); else add('low', plate, 0);
            if (pvp) add('low', ['Damage Control II', 'Damage Control I'], 1);
            dmgTake.slice(0, 2).forEach((d) => { if (P.low.length < si.low - lowDmg) add('low', [hardA[d], 'Multispectrum Energized Membrane II', hardA[d].replace(/ II$/, ' I')], 3); });
            if (P.low.length < si.low - lowDmg) add('low', active && si.low >= 6 ? repper : ['Multispectrum Energized Membrane II', 'Multispectrum Energized Membrane I'], 3);
            while (P.low.length < si.low - lowDmg) add('low', ['Multispectrum Energized Membrane II', 'Multispectrum Energized Membrane I'], 4);
            for (let i = 0; i < lowDmg; i++) add('low', [P.dmgMod, P.dmgMod.replace(/ II$/, ' I')], 2);
            while (midsFree() > 0) add('mid', P.dmgMod === 'Drone Damage Amplifier II' ? ['Omnidirectional Tracking Link II', 'Cap Recharger II'] : ['Cap Recharger II', 'Cap Recharger I'], 5);
            const rigs = active ? [`${S} Auxiliary Nano Pump I`, `${S} Nanobot Accelerator I`, `${S} ${rigA[dmgTake[0]]}`] : [`${S} Trimark Armor Pump I`, `${S} Trimark Armor Pump I`, `${S} Trimark Armor Pump I`];
            rigs.slice(0, si.rigs).forEach((x, i) => add('rig', [x], 2 + i));
        }
        // свободные хаи: нейтрализатор (ПвП) или сальважер (миссии)
        const freeHi = si.hi - P.high.length;
        for (let i = 0; i < freeHi; i++) {
            if ((pvp || B.neut) && i === 0) add('high', [`${['', 'Small', 'Medium', 'Heavy'][r]} Energy Neutralizer II`, `${['', 'Small', 'Medium', 'Heavy'][r]} Energy Neutralizer I`], 7);
            else if (k === 'mission' && i === 0) add('high', ['Salvager II', 'Salvager I'], 8);
        }
        return P;
    }

    /* ---------- сборка: проверка навыков, ЦПУ/реактор, подгонка ---------- */
    async function realize(shipId, P, ctx) {
        const entries = [];
        for (const slot of ['low', 'mid', 'high', 'rig']) P[slot].forEach((e) => entries.push(Object.assign({ slot }, e)));
        const names = entries.flatMap((e) => e.alts.concat(e.ammo ? e.alts.flatMap((a) => e.ammo(a)) : []))
            .concat(P.drones.flatMap((d) => d.opts.map((o) => o.name)), P.cargo.map((c) => c.name), ['Co-Processor II', 'Reactor Control Unit II', 'Power Diagnostic System II']);
        await resolve(names);
        const fitsShip = async (id) => {   // ограничения «только на такие группы/типы кораблей»
            const t = await D.typeOf(id);
            const g = CAN_GROUP.map((a) => t.a[a]).filter(Boolean); const ty = CAN_TYPE.map((a) => t.a[a]).filter(Boolean);
            if (!g.length && !ty.length) return true;
            return g.includes(ctx.si.t.g) || ty.includes(shipId);
        };
        const pick = async (alts, from = 0) => { for (let i = from; i < alts.length; i++) { const id = idOf(alts[i]); if (id && await canUse(id, ctx.skills) && await slotOf(id) && await fitsShip(id)) return i; } return -1; };
        for (const e of entries) e.i = await pick(e.alts);
        let list = entries.filter((e) => e.i >= 0);
        // риги: калибровка
        const si = ctx.si;
        let cal = 0;
        for (const e of list.filter((x) => x.slot === 'rig')) { const t = await D.typeOf(idOf(e.alts[e.i])); const c = (t && t.a[1153]) || 0; if (cal + c > si.calib || (t && t.a[1547] && t.a[1547] !== si.a[1547])) e.drop = true; else cal += c; }
        list = list.filter((e) => !e.drop);
        const drones = [];
        for (const d of P.drones) { for (const o of d.opts) { const id = idOf(o.name); if (id && await canUse(id, ctx.skills)) { drones.push({ name: o.name, typeId: id, qty: o.qty }); break; } } }
        const charge = async (e) => {
            if (!e.ammo) return null;
            for (const n of e.ammo(e.alts[e.i])) { const id = idOf(n); if (id && await canUse(id, ctx.skills)) return { name: n, id }; }
            return null;
        };
        const ev = async () => {
            for (const e of list) e.ch = await charge(e);
            return D.evaluate({ ship: shipId, modules: list.map((e) => ({ typeId: idOf(e.alts[e.i]), charge: e.ch && e.ch.id })), drones: drones.map((d) => ({ typeId: d.typeId, qty: d.qty })),
                skills: ctx.skills, implants: ctx.implants, active: true, wantAttrs: WANT });
        };
        let r = await ev();
        for (let step = 0; step < 24; step++) {
            const cpuShort = r.cpuUse - r.cpuOut; const pgShort = r.pgUse - r.pgOut;
            if (cpuShort <= 1e-6 && pgShort <= 1e-6) break;
            const k = pgShort > 0 ? 30 : 50;
            // 1) упростить самый «тяжёлый» модуль (оружие — всё сразу)
            let best = null;
            for (const e of list) {
                if (e.i + 1 >= e.alts.length) continue;
                const t = await D.typeOf(idOf(e.alts[e.i]));
                const use = (t && t.a[k]) || 0;
                if (use > 0 && (!best || use > best.use)) best = { e, use };
            }
            if (best && step < 12) {
                const name = best.e.alts[best.e.i];
                for (const e of list.filter((x) => x.alts[x.i] === name)) { const ni = await pick(e.alts, e.i + 1); if (ni >= 0) e.i = ni; else e.dead = true; }
                list = list.filter((e) => !e.dead);
            } else {
                // 2) модуль на ресурсы в лоу вместо наименее важного; 3) снять наименее важный
                const fixer = pgShort > 0 ? ['Reactor Control Unit II', 'Power Diagnostic System II'] : ['Co-Processor II'];
                const lows = list.filter((e) => e.slot === 'low' && !e.fixer).sort((a, b) => b.prio - a.prio);
                const fi = await pick(fixer);
                if (lows.length && fi >= 0 && lows[0].prio >= 2) Object.assign(lows[0], { alts: fixer, i: fi, fixer: true, prio: 9 });
                else {
                    const rest = list.filter((e) => !e.weapon && !e.tool && !e.fixer).sort((a, b) => b.prio - a.prio);
                    if (!rest.length) break;
                    list = list.filter((e) => e !== rest[0]);
                }
            }
            r = await ev();
        }
        const cargo = [];
        for (const c of P.cargo) { const id = idOf(c.name); if (id && !cargo.length) cargo.push({ name: c.name, qty: c.qty }); }
        return { list, drones, cargo, r };
    }

    /* ---------- характеристики собранного фита ---------- */
    function analyze(res, task) {
        const { r } = res; const v = r.val; const ship = r.shipItem; const ch = r.char;
        const out = { dps: 0, dmg: [0, 0, 0, 0], mining: 0, rep: 0 };
        r.items.forEach((it) => {
            if (it.kind === 'mod') {
                const cyc = (v(it, 51) || v(it, 73)) / 1000;
                if (it.t.e.includes(42) && it.charge && cyc) { DMG_ATTR.forEach((a, i) => { const d = v(it.charge, a) * v(it, 64) / cyc; out.dmg[i] += d; out.dps += d; }); }
                if (it.t.e.includes(40) && it.charge && cyc) { DMG_ATTR.forEach((a, i) => { const d = v(it.charge, a) * (v(ch, 212) || 1) / cyc; out.dmg[i] += d; out.dps += d; }); }
                if (v(it, 77) && v(it, 73)) out.mining += v(it, 77) / (v(it, 73) / 1000) * 60;
            }
        });
        const maxD = Math.max(1, Math.round(v(ch, 352)) || 5);
        let left = maxD; let bw = v(ship, 1271);
        r.items.filter((it) => it.kind === 'drone').forEach((it) => {
            const per = v(it, 1272) || 5;
            const n = Math.max(0, Math.min(it.qty, left, Math.floor(bw / per)));
            left -= n; bw -= n * per;
            const cyc = v(it, 51) / 1000;
            if (n && cyc) DMG_ATTR.forEach((a, i) => { const d = n * v(it, a) * (v(it, 64) || 1) / cyc; out.dmg[i] += d; out.dps += d; });
        });
        const w = task.deal || [0.25, 0.25, 0.25, 0.25];
        const layer = (k, hp) => ({ hp: v(ship, hp), res: RES[k].map((a) => v(ship, a)) });
        const L = { shield: layer('shield', 263), armor: layer('armor', 265), hull: layer('hull', 9) };
        const eff = (l) => l.res.reduce((s, x, i) => s + x * w[i], 0) || 1;
        out.ehp = Object.values(L).reduce((s, l) => s + l.hp / eff(l), 0);
        out.resist = { shield: L.shield.res.map((x) => (1 - x) * 100), armor: L.armor.res.map((x) => (1 - x) * 100) };
        // активный ремонт и пассивная регенерация щита
        let capUse = 0;
        r.items.filter((it) => it.kind === 'mod').forEach((it) => {
            const cyc = (v(it, 73) || v(it, 51)) / 1000;
            if (!cyc) return;
            if (v(it, 68)) out.rep += v(it, 68) / cyc / eff(L.shield);
            if (v(it, 84)) out.rep += v(it, 84) / cyc / eff(L.armor);
            if (v(it, 6) > 0) capUse += v(it, 6) / cyc;
        });
        out.passive = 2.5 * L.shield.hp / (v(ship, 479) / 1000) / eff(L.shield);
        const cap = v(ship, 482); const rech = v(ship, 55) / 1000;
        const peak = rech ? 2.5 * cap / rech : 0;
        out.cap = { use: capUse, peak, stable: capUse <= peak, pct: capUse <= peak ? 100 * (1 - capUse / peak * 0.75) : 0 };
        // скорость с ускорителем
        let vel = v(ship, 37); let mass = v(ship, 4);
        const prop = r.items.find((it) => it.kind === 'mod' && (it.t.e.includes(6731) || it.t.e.includes(6730)));
        if (prop) { mass += v(prop, 796); vel *= 1 + v(prop, 20) * v(prop, 567) / mass / 100; }
        out.vel = vel; out.align = Math.log(4) * mass * v(ship, 70) / 1e6;
        out.warp = v(ship, 600) * (v(ship, 1281) || 1); out.cargo = v(ship, 38);
        out.cpu = [r.cpuUse, r.cpuOut]; out.pg = [r.pgUse, r.pgOut];
        // дальность: оружие
        const wpn = r.items.find((it) => it.kind === 'mod' && (it.t.e.includes(42) || it.t.e.includes(40)) && it.charge);
        if (wpn && wpn.t.e.includes(42)) out.range = `${fmt(v(wpn, 54) / 1000, 1)} + ${fmt(v(wpn, 158) / 1000, 1)} км`;
        if (wpn && wpn.t.e.includes(40)) out.range = `${fmt(v(wpn.charge, 37) * v(wpn.charge, 281) / 1e6, 1)} км`;
        return out;
    }

    function eft(shipName, title, res) {
        const by = (slot) => res.list.filter((e) => e.slot === slot).map((e) => e.alts[e.i] + (e.ch ? `, ${e.ch.name}` : ''));
        const parts = [`[${shipName}, ${title}]`, by('low').join('\n'), by('mid').join('\n'), by('high').join('\n'), by('rig').join('\n')];
        let t = parts.join('\n\n');
        if (res.drones.length) t += '\n\n\n' + res.drones.map((d) => `${d.name} x${d.qty}`).join('\n');
        const ammo = new Map();
        res.list.filter((e) => e.ch).forEach((e) => ammo.set(e.ch.name, (ammo.get(e.ch.name) || 0) + 1));
        const cargo = [...res.cargo.map((c) => `${c.name} x${c.qty}`), ...[...ammo.keys()].map((n) => `${n} x${/Torpedo|Cruise|Missile|Rocket/.test(n) ? 2000 : 4000}`)];
        if (cargo.length) t += (res.drones.length ? '\n\n' : '\n\n\n') + cargo.join('\n');
        return t;
    }

    /* ---------- характеристики сохранённого фита (для сравнения) ---------- */
    const ctxCache = new Map();
    function ctxFor(cid) {
        const k = cid || 'allV';
        if (!ctxCache.has(k)) ctxCache.set(k, (cid ? charSkills(cid) : allSkillsV().then((skills) => ({ skills, implants: [] }))).catch((e) => { ctxCache.delete(k); throw e; }));
        return ctxCache.get(k);
    }
    function parseText(text) {
        const lines = String(text).replace(/\r/g, '').split('\n').map((l) => l.trim());
        const head = (lines.find(Boolean) || '').match(/^\[([^,\]]+),?\s*([^\]]*)\]$/);
        const mods = []; const stacks = [];
        lines.slice(lines.findIndex(Boolean) + 1).forEach((l) => {
            if (!l || /^\[empty .* slot\]$/i.test(l) || /\/offline$/i.test(l)) return;
            const q = l.match(/^(.*?)\s+x(\d+)$/i);
            if (q) { stacks.push({ name: q[1].split(',')[0].trim(), qty: +q[2] }); return; }
            const [name, charge] = l.split(',').map((x) => x.trim());
            mods.push({ name, charge: charge || '' });
        });
        return { ship: head ? head[1].trim() : '', title: head ? head[2].trim() : '', mods, stacks };
    }
    async function statsOfText(text, cid) {
        const p = parseText(text);
        await resolve([p.ship, ...p.mods.flatMap((m) => [m.name, m.charge]), ...p.stacks.map((x) => x.name)].filter(Boolean));
        const shipId = idOf(p.ship);
        if (!shipId) return null;
        const ctx = await ctxFor(cid);
        const drones = [];
        for (const x of p.stacks) { const t = idOf(x.name) && await D.typeOf(idOf(x.name)); if (t && t.c === 18) drones.push({ typeId: idOf(x.name), qty: x.qty }); }
        const modules = p.mods.filter((m) => idOf(m.name)).map((m) => ({ typeId: idOf(m.name), charge: idOf(m.charge) || undefined }));
        const r = await D.evaluate({ ship: shipId, modules, drones, skills: ctx.skills, implants: ctx.implants, active: true, wantAttrs: WANT });
        const st = analyze({ r }, {});
        const items = [{ typeId: shipId }, ...modules.map((m) => ({ typeId: m.typeId })), ...drones];
        await loadPrices(items.map((x) => x.typeId));
        const c = costOf(items); st.cost = c.best; st.costHubs = c.hubs;
        st.mods = p.mods.map((m) => m.name);
        st.drones = drones.map((d) => `${p.stacks.find((x) => idOf(x.name) === d.typeId).name} ×${d.qty}`);
        return st;
    }

    /* ---------- стоимость: минимальная цена продажи в 4 торговых хабах (ESI, как на вкладке цепочек) ---------- */
    const HUBS = (typeof PI_PRICE_HUBS !== 'undefined' ? PI_PRICE_HUBS : [
        { name: 'Amarr', regionId: 10000043, systemId: 30002187 }, { name: 'Dodixie', regionId: 10000032, systemId: 30002659 },
        { name: 'Jita', regionId: 10000002, systemId: 30000142 }, { name: 'Rens', regionId: 10000030, systemId: 30002510 }]);
    const PRICE_KEY = 'evepi.fitPrices';
    const prices = load(PRICE_KEY, {});
    const pricePend = new Map();
    function hubPrice(typeId, hub) {
        const k = `${typeId}|${hub.name}`;
        const c = prices[k];
        if (c && Date.now() - c.at < 2 * 3600e3) return Promise.resolve(c.p);
        if (!pricePend.has(k)) {
            pricePend.set(k, (async () => {
                let p = null;
                try {
                    if (typeof EVE_PRICES !== 'undefined') p = (await EVE_PRICES.sellMin({ typeId, regionId: hub.regionId, systemId: hub.systemId })).price;
                    else {
                        const o = await fetch(`${ESI}/markets/${hub.regionId}/orders/?order_type=sell&type_id=${typeId}&datasource=tranquility`).then((r) => r.json());
                        o.filter((x) => x.system_id === hub.systemId).forEach((x) => { if (p == null || x.price < p) p = x.price; });
                    }
                    prices[k] = { p, at: Date.now() }; store(PRICE_KEY, prices);
                } catch (e) { /* нет цены — считаем без этого хаба */ }
                pricePend.delete(k);
                return p;
            })());
        }
        return pricePend.get(k);
    }
    async function loadPrices(typeIds, onProgress) {
        const list = [...new Set(typeIds.filter(Boolean))].flatMap((id) => HUBS.map((h) => [id, h]));
        let done = 0;
        await pool(list, async ([id, h]) => { await hubPrice(id, h); done++; if (onProgress) onProgress(done, list.length); }, 8);
    }
    const cachedPrice = (id, hub) => { const c = prices[`${id}|${hub.name}`]; return c ? c.p : null; };
    // items: [{typeId, qty}] → по хабам и «лучшая» (каждый предмет — где дешевле)
    function costOf(items) {
        const hubs = {}; let best = 0; const missing = [];
        HUBS.forEach((h) => { hubs[h.name] = 0; });
        items.forEach(({ typeId, qty = 1 }) => {
            let min = null;
            HUBS.forEach((h) => { const p = cachedPrice(typeId, h); if (p == null) hubs[h.name] = null; else if (hubs[h.name] != null) hubs[h.name] += p * qty; if (p != null && (min == null || p < min)) min = p; });
            if (min == null) missing.push(typeId); else best += min * qty;
        });
        return { hubs, best, missing };
    }
    async function pool(list, fn, n) {
        const out = []; let i = 0;
        await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
        return out;
    }
    const isk = (v) => (v == null ? '—' : v >= 1e9 ? `${fmt(v / 1e9, 2)} млрд` : `${fmt(v / 1e6, 1)} млн`);

    /* ---------- улучшение фита: поочерёдные замены модулей, только если расчёт показывает выигрыш ---------- */
    const PREFS = {
        balance: { d: 1, t: 1, v: 0.2, m: 1, n: 'баланс' }, dps: { d: 2, t: 0.6, v: 0.1, m: 1, n: 'урон' },
        tank: { d: 0.6, t: 2, v: 0.1, m: 0.5, n: 'выживаемость' }, speed: { d: 0.6, t: 0.6, v: 1.5, m: 0.5, n: 'скорость' },
        mining: { d: 0.2, t: 0.5, v: 0.1, m: 2, n: 'копка' },
    };
    const okFit = (st) => st.cpu[0] <= st.cpu[1] + 1e-6 && st.pg[0] <= st.pg[1] + 1e-6;
    const tankOf = (st) => st.ehp + 60 * (st.rep + (st.passive > 5 ? st.passive : 0));
    function scoreOf(st, b, w) {
        if (!okFit(st)) return -1000 - Math.max(0, st.cpu[0] - st.cpu[1]) - Math.max(0, st.pg[0] - st.pg[1]);
        // стоимость: дороже фит — больше потеря при сливе, поэтому рост цены идёт в минус
        const cost = w.c && st.cost != null && b.cost ? w.c * (st.cost - b.cost) / b.cost : 0;
        return w.d * st.dps / Math.max(b.dps, 1) + w.t * tankOf(st) / Math.max(tankOf(b), 1) + w.v * st.vel / Math.max(b.vel, 1)
            + w.m * st.mining / Math.max(b.mining, 1) + (st.cap.stable ? 0.3 : 0) - cost;
    }
    function famOf(names) {
        const s2 = names.join('|');
        if (/Blaster|Railgun/.test(s2)) return 'hybrid';
        if (/AutoCannon|Artillery|Howitzer|Repeating Cannon/i.test(s2)) return 'projectile';
        if (/Laser/.test(s2)) return 'energy';
        if (/Launcher/.test(s2) && !/Probe Launcher/.test(s2)) return 'missile';
        return null;
    }
    function pools(si, fam, hasDrones) {
        const r = Math.min(3, si.rig); const S = SIZE[r];
        const dmg = fam === 'missile' ? 'Ballistic Control System II' : fam ? TURRETS[fam].mod : null;
        const low = [dmg, hasDrones && 'Drone Damage Amplifier II', 'Damage Control II', 'Multispectrum Energized Membrane II',
            ...[, ['400mm Steel Plates II', '200mm Steel Plates II'], ['1600mm Steel Plates II', '800mm Steel Plates II'], ['1600mm Steel Plates II']][r],
            `${['', 'Small', 'Medium', 'Large'][r]} Armor Repairer II`, 'EM Armor Hardener II', 'Thermal Armor Hardener II', 'Kinetic Armor Hardener II', 'Explosive Armor Hardener II',
            'Power Diagnostic System II', 'Co-Processor II', 'Reactor Control Unit II', 'Capacitor Power Relay II', 'Nanofiber Internal Structure II', 'Overdrive Injector System II',
            fam && fam !== 'missile' && 'Tracking Enhancer II', fam === 'missile' && 'Missile Guidance Enhancer II'];
        const mid = [...[, ['Medium Shield Extender II', 'Small Shield Extender II'], ['Large Shield Extender II', 'Medium Shield Extender II'], ['Large Shield Extender II']][r],
            ...[, ['Small Shield Booster II', 'Medium Shield Booster II'], ['Medium Shield Booster II', 'Large Shield Booster II'], ['Large Shield Booster II', 'X-Large Shield Booster II']][r],
            'Shield Boost Amplifier II', 'EM Shield Hardener II', 'Thermal Shield Hardener II', 'Kinetic Shield Hardener II', 'Explosive Shield Hardener II', 'Multispectrum Shield Hardener II',
            'Cap Recharger II', `${['', '1MN', '10MN', '100MN'][r]} Afterburner II`, `${['', '5MN', '50MN', '500MN'][r]} Microwarpdrive II`,
            hasDrones && 'Omnidirectional Tracking Link II', fam && fam !== 'missile' && 'Tracking Computer II', fam === 'missile' && 'Missile Guidance Computer II'];
        const rig = [fam === 'missile' ? 'Warhead Calefaction Catalyst I' : fam ? TURRETS[fam].rig : null, 'Core Defense Field Extender I', 'Core Defense Operational Solidifier I',
            'Trimark Armor Pump I', 'Auxiliary Nano Pump I', 'Nanobot Accelerator I', 'EM Shield Reinforcer I', 'Thermal Shield Reinforcer I', 'Kinetic Shield Reinforcer I', 'Explosive Shield Reinforcer I',
            'EM Armor Reinforcer I', 'Thermal Armor Reinforcer I', 'Kinetic Armor Reinforcer I', 'Explosive Armor Reinforcer I', 'Capacitor Control Circuit I', 'Semiconductor Memory Cell I',
            'Polycarbon Engine Housing I', 'Ancillary Current Router I', 'Processor Overclocking Unit I'].filter(Boolean).map((n) => `${S} ${n}`);
        return { low: low.filter(Boolean), mid: mid.filter(Boolean), rig };
    }
    const PROP = [6730, 6731];
    async function improveText(text, cid, prefKey, onProgress, opt = {}) {
        const p = parseText(text);
        const ctx = await ctxFor(cid);
        await resolve([p.ship, ...p.mods.flatMap((m) => [m.name, m.charge]), ...p.stacks.map((x) => x.name)].filter(Boolean));
        const shipId = idOf(p.ship);
        if (!shipId) throw new Error(`корабль «${p.ship}» не распознан`);
        const si = await shipInfo(shipId);
        const drones = []; const cargo = [];
        for (const x of p.stacks) { const t = idOf(x.name) && await D.typeOf(idOf(x.name)); if (t && t.c === 18) drones.push({ typeId: idOf(x.name), qty: x.qty, line: `${x.name} x${x.qty}` }); else cargo.push(`${x.name} x${x.qty}`); }
        const state = [];
        for (const m of p.mods) { const id = idOf(m.name); if (!id) continue; state.push({ name: m.name, id, slot: await slotOf(id), charge: m.charge, chargeId: idOf(m.charge) || undefined }); }
        const evalS = async (st) => {
            const r = await D.evaluate({ ship: shipId, modules: st.map((e) => ({ typeId: e.id, charge: e.chargeId })), drones, skills: ctx.skills, implants: ctx.implants, active: true, wantAttrs: WANT });
            return analyze({ r }, {});
        };
        const costItems = (st) => [{ typeId: shipId }, ...st.map((e) => ({ typeId: e.id })), ...drones.map((d) => ({ typeId: d.typeId, qty: d.qty }))];
        const evalC = async (st) => { const x = await evalS(st); const c = costOf(costItems(st)); x.cost = c.best; x.costHubs = c.hubs; x.costMissing = c.missing.length; return x; };
        const key = prefKey && PREFS[prefKey] ? prefKey : null;
        // кандидаты: доступны персонажу, подходят к слоту, кораблю и размеру ригов
        const fam = famOf(state.filter((e) => e.slot === 'high').map((e) => e.name));
        const pool = pools(si, fam, drones.length > 0);
        await resolve([...pool.low, ...pool.mid, ...pool.rig]);
        const cand = { low: [], mid: [], rig: [] };
        for (const slot of ['low', 'mid', 'rig']) {
            for (const n of pool[slot]) {
                let name = n; let id = idOf(name);
                if (id && !(await canUse(id, ctx.skills)) && / II$/.test(name)) { name = name.replace(/ II$/, ' I'); await resolve([name]); id = idOf(name); }
                if (!id || !(await canUse(id, ctx.skills)) || (await slotOf(id)) !== slot) continue;
                const t = await D.typeOf(id);
                if (slot === 'rig' && t.a[1547] && t.a[1547] !== si.a[1547]) continue;
                cand[slot].push({ name, id, t });
            }
        }
        if (onProgress) onProgress(0, 0, 'цены');
        await loadPrices([shipId, ...state.map((e) => e.id), ...drones.map((d) => d.typeId), ...['low', 'mid', 'rig'].flatMap((k) => cand[k].map((c) => c.id))], (n, t) => onProgress && onProgress(n, t, 'цены'));
        const base = await evalC(state);
        const explorer = state.some((e) => /Probe Launcher|Data Analyzer|Relic Analyzer/.test(e.name));
        const w = { ...PREFS[key || (base.mining > 0 ? 'mining' : explorer ? 'speed' : 'balance')], c: opt.costWeight == null ? 0.5 : opt.costWeight };
        const limit = opt.limit > 0 ? opt.limit : null;
        const calib = async (st) => { let c = 0; for (const e of st.filter((x) => x.slot === 'rig')) { const t = await D.typeOf(e.id); c += (t && t.a[1153]) || 0; } return c; };
        const legal = async (st, i) => {
            const e = st[i]; const t = await D.typeOf(e.id);
            if (t.a[1544]) { let n = 0; for (const x of st) { const tx = await D.typeOf(x.id); if (tx && tx.g === t.g) n++; } if (n > t.a[1544]) return false; }
            if (PROP.some((x) => t.e.includes(x))) { for (let j = 0; j < st.length; j++) { if (j === i) continue; const t2 = await D.typeOf(st[j].id); if (PROP.some((x) => t2.e.includes(x))) return false; } }
            if (e.slot === 'rig' && await calib(st) > si.calib) return false;
            return true;
        };
        // роль фита не ломаем: заменяем только «улучшаемые» модули, ускоритель — только на ускоритель,
        // скорость не роняем больше чем на 15% (кроме цели «выживаемость»)
        const TUNABLE = /Shield Extender|Shield Booster|Boost Amplifier|Shield Amplifier|Hardener|Plates|Armor Repairer|Membrane|Damage Control|Power Diagnostic|Co-Processor|Reactor Control|Capacitor Power Relay|Cap Recharger|Cap Battery|Overdrive|Nanofiber|Inertial|Micro Auxiliary|Magnetic Field|Gyrostabilizer|Heat Sink|Ballistic Control|Drone Damage|Tracking|Guidance|Afterburner|Microwarpdrive/i;
        const ROLE_RIG = /Low Friction|Hyperspatial|Cargohold Optimization|Gravity Capacitor|Memetic Algorithm|Emission Scope|Ice Harvester|Mining|Cargohold|Salvage|Signal Focusing|Targeting System Subcontroller|Ionic Field/i;
        const isProp = (t) => PROP.some((x) => t.e.includes(x));
        const tunable = async (e) => (e.slot === 'rig' ? !ROLE_RIG.test(e.name) : TUNABLE.test(e.name));
        const speedGuard = (key || w.n) !== 'выживаемость';
        let cur = state.map((e) => ({ ...e })); let curSt = base; let curSc = scoreOf(base, base, w);
        const changes = []; let tried = 0;
        const total = cur.filter((e) => cand[e.slot]).reduce((a, e) => a + cand[e.slot].length, 0) * 2;
        for (let pass = 0; pass < 2; pass++) {
            let improved = false;
            for (let i = 0; i < cur.length; i++) {
                const slot = cur[i].slot;
                if (!cand[slot] || !(await tunable(cur[i]))) continue;
                const curProp = isProp(await D.typeOf(cur[i].id));
                let best = null;
                for (const c of cand[slot]) {
                    tried++;
                    if (c.name === cur[i].name || isProp(c.t) !== curProp) continue;
                    const next = cur.map((e) => ({ ...e })); next[i] = { name: c.name, id: c.id, slot, t: c.t };
                    if (!(await legal(next, i))) continue;
                    const st = await evalC(next);
                    if (limit && st.cost > limit && st.cost > curSt.cost) continue;
                    if (speedGuard && st.vel < base.vel * (w.n === 'скорость' ? 0.995 : 0.85)) continue;
                    const sc = scoreOf(st, base, w);
                    if (sc > curSc + 0.01 && (!best || sc > best.sc)) best = { c, st, sc, next };
                }
                if (onProgress) onProgress(Math.min(tried, total), total);
                if (best) {
                    changes.push({ slot, from: cur[i].name, to: best.c.name, before: curSt, after: best.st });
                    cur = best.next; curSt = best.st; curSc = best.sc; improved = true;
                }
            }
            if (!improved) break;
        }
        // текст фита
        const by = (slot) => cur.filter((e) => e.slot === slot).map((e) => e.name + (e.charge ? `, ${e.charge}` : ''));
        let out = [`[${p.ship}, ${p.title}${/\(улучш\.\)$/.test(p.title) ? '' : ' (улучш.)'}]`, by('low').join('\n'), by('mid').join('\n'), by('high').join('\n'), by('rig').join('\n'), by('sub').join('\n')].filter((x, k) => k < 5 || x).join('\n\n');
        if (drones.length) out += '\n\n\n' + drones.map((d) => d.line).join('\n');
        if (cargo.length) out += (drones.length ? '\n\n' : '\n\n\n') + cargo.join('\n');
        return { text: out, before: base, after: curSt, changes, pref: w.n, costWeight: w.c, limit };
    }
    // чем изменение лучше — по разнице характеристик
    function whyText(a, b) {
        const d = (x, y) => (y ? Math.round((x - y) / Math.abs(y) * 100) : 0);
        const out = [];
        const add = (label, x, y) => { const v = d(x, y); if (Math.abs(v) >= 2) out.push(`${label} ${v > 0 ? '+' : ''}${v}%`); };
        add('урон', b.dps, a.dps); add('прочность', tankOf(b), tankOf(a)); add('скорость', b.vel, a.vel); add('копка', b.mining, a.mining);
        if (!a.cap.stable && b.cap.stable) out.push('накопитель стал стабилен');
        if (a.cap.stable && !b.cap.stable) out.push('накопитель перестал быть стабилен');
        if (!okFit(a) && okFit(b)) out.push('фит теперь встаёт');
        if (a.cost != null && b.cost != null && Math.abs(b.cost - a.cost) >= 1e5) out.push(`стоимость ${b.cost > a.cost ? '+' : '−'}${isk(Math.abs(b.cost - a.cost))} ISK`);
        return out.join(', ') || 'небольшой выигрыш';
    }
    window.evepiFitGen = { statsOfText, improveText, whyText, PREFS, isk, HUBS };

    /* ---------- окно ---------- */
    const modal = document.createElement('div');
    modal.className = 'ct-modal'; modal.hidden = true;
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `<div class="ct-modal-box gen-box">
        <h3 class="ct-modal-title">Генератор фитов</h3>
        <div class="gen-cols">
            <form class="gen-form" autocomplete="off">
                <div class="gen-seg" role="radiogroup">
                    <label><input type="radio" name="goal" value="earn" checked><span>Заработок</span></label>
                    <label><input type="radio" name="goal" value="pvp"><span>Бой</span></label>
                </div>
                <div class="gen-earn">
                    <label>Чем заработать <select class="ct-input" name="earn">
                        <option value="anom">Аномалии (крабинг NPC)</option><option value="mission">Миссии</option>
                        <option value="expedition">Экспедиции (DED-комплексы)</option><option value="mine">Копка</option><option value="haul">Перевозка</option><option value="explore">Исследование (сканинг)</option></select></label>
                    <label class="gen-exp" hidden>Экспедиция <select class="ct-input" name="exp"></select></label>
                    <small class="gen-exp-info bd-dim" hidden></small>
                    <label class="gen-haul" hidden>Приоритет <select class="ct-input" name="haul"><option value="safe">Безопасность (маскировка, танк, разгон)</option><option value="cargo">Объём трюма</option></select></label>
                    <label class="gen-mine" hidden>Что копать <select class="ct-input" name="mine"><option value="ore">Руда</option><option value="ice">Лёд</option><option value="gas">Газ</option></select></label>
                    <label class="gen-explore" hidden>Объекты <select class="ct-input" name="explore"><option value="both">Данные и реликвии</option><option value="data">Данные</option><option value="relic">Реликвии</option></select></label>
                    <label class="gen-reg">Регион <select class="ct-input" name="region"><option value="">— выберите регион —</option></select></label>
                    <small class="gen-sys-info bd-dim"></small>
                    <label class="gen-fac">Противник (NPC) <select class="ct-input" name="faction">${Object.entries(FACTIONS).map(([k, f]) => `<option value="${k}">${f.n}</option>`).join('')}</select></label>
                </div>
                <div class="gen-pvp" hidden>
                    <label>Корабль противника <input class="ct-input" name="enemy" placeholder="например, Thorax (можно пусто)"></label>
                    <label>или класс <select class="ct-input" name="eclass"><option value="frig">Фрегаты и эсминцы</option><option value="cruiser" selected>Крейсера</option><option value="big">Линейные крейсера и линкоры</option></select></label>
                    <label>Роль <select class="ct-input" name="role"><option value="solo">Соло</option><option value="brawl">Ближний бой</option><option value="kite">Кайт (на дистанции)</option><option value="fleet">Флот</option></select></label>
                </div>
                <label>Корабль <input class="ct-input" name="ship" placeholder="пусто — подберу сам"></label>
                <label class="gen-check"><input type="checkbox" name="allv"> Без моих навыков (все навыки V)</label>
                <button type="submit" class="btn card-add gen-go">Сгенерировать</button>
                <small class="gen-note bd-dim">Навыки — персонажа, выбранного на вкладке «Фиты».</small>
            </form>
            <div class="gen-out"><p class="bd-dim">Заполните условия слева и нажмите «Сгенерировать».</p></div>
        </div>
        <button type="button" class="ct-modal-close" aria-label="Закрыть">×</button>
    </div>`;
    document.body.appendChild(modal);
    const form = modal.querySelector('form');
    const outEl = modal.querySelector('.gen-out');
    const sysInfo = modal.querySelector('.gen-sys-info');
    const sync = () => {
        const goal = form.goal.value; const earn = form.earn.value;
        modal.querySelector('.gen-earn').hidden = goal !== 'earn';
        modal.querySelector('.gen-pvp').hidden = goal !== 'pvp';
        modal.querySelector('.gen-mine').hidden = earn !== 'mine';
        modal.querySelector('.gen-haul').hidden = earn !== 'haul';
        modal.querySelector('.gen-reg').hidden = earn === 'mine' || earn === 'explore' || earn === 'expedition' || earn === 'haul';
        modal.querySelector('.gen-exp').hidden = earn !== 'expedition';
        modal.querySelector('.gen-exp-info').hidden = earn !== 'expedition';
        if (earn === 'expedition') onExp();
        modal.querySelector('.gen-explore').hidden = earn !== 'explore';
        modal.querySelector('.gen-fac').hidden = earn === 'mine' || earn === 'explore' || earn === 'haul';
    };
    form.addEventListener('change', sync);
    const close = () => { modal.hidden = true; };
    modal.querySelector('.ct-modal-close').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });
    const btn = document.getElementById('fits-gen');
    if (btn) btn.addEventListener('click', () => { modal.hidden = false; sync(); });

    /* регионы: список из ESI (без вормхолов и Бездны), пираты — по REGION_RATS */
    const regionFac = (name) => Object.keys(REGION_RATS).find((k) => REGION_RATS[k].includes(name));
    async function loadRegions() {
        let list = load('evepi.regions', null);
        if (!list) {
            const ids = await fetch(`${ESI}/universe/regions/?datasource=tranquility`).then((r) => r.json());
            const names = await fetch(`${ESI}/universe/names/?datasource=tranquility`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids) }).then((r) => r.json());
            list = names.map((x) => x.name).filter((n) => !/^[A-Z]{1,3}-R\d|^ADR\d|^VR-\d|^PR-\d/.test(n)).sort((x, y) => x.localeCompare(y));
            store('evepi.regions', list);
        }
        const sel = form.region; const cur = load('evepi.genRegion', '');
        const opt = (n) => { const f = regionFac(n); return `<option value="${esc(n)}"${n === cur ? ' selected' : ''}>${esc(n)}${f ? ` — ${FACTIONS[f].n}` : ''}</option>`; };
        sel.innerHTML = '<option value="">— выберите регион —</option>'
            + `<optgroup label="Известно, какие пираты">${list.filter(regionFac).map(opt).join('')}</optgroup>`
            + `<optgroup label="Остальные">${list.filter((n) => !regionFac(n)).map(opt).join('')}</optgroup>`;
        onRegion();
    }
    function onRegion() {
        const n = form.region.value;
        store('evepi.genRegion', n);
        const f = regionFac(n);
        if (f && form.earn.value !== 'mission') form.faction.value = f;
        sysInfo.innerHTML = !n ? '' : f ? `Пираты в аномалиях: <b>${FACTIONS[f].n}</b>` : 'Для этого региона противник не задан — выберите ниже.';
    }
    form.region.addEventListener('change', onRegion);
    let regionsLoaded = false;
    if (btn) btn.addEventListener('click', () => { if (!regionsLoaded) { regionsLoaded = true; loadRegions().catch(() => { regionsLoaded = false; }); } });

    /* экспедиции (DED-комплексы): список — с вкладки «Карты» → «Эскалации»; ворота ограничивают размер корабля */
    const ESC_FAC = { 'Angel Cartel': 'angels', 'Blood Raiders': 'blood', Guristas: 'guristas', "Sansha's Nation": 'sansha', Serpentis: 'serpentis', 'Rogue Drones': 'drones' };
    const expList = () => (window.evepiEscList || []);
    function gateOf(ded) {
        const lvl = parseInt(ded, 10) || 10;
        if (lvl <= 3) return { list: 'ded3', n: 'фрегаты и эсминцы' };
        if (lvl === 4) return { list: 'ded4', n: 'до крейсеров, без Т3-крейсеров' };
        if (lvl === 5) return { list: 'ded5', n: 'до крейсеров, Т3 можно' };
        if (lvl <= 7) return { list: 'ded6', n: 'до линейных крейсеров' };
        return { list: 'anom', n: 'любые, кроме капитальных' };
    }
    function fillExp() {
        const sel = form.exp; if (sel.options.length) return;
        const by = {};
        expList().forEach((e, i) => { (by[e.faction] = by[e.faction] || []).push(`<option value="${i}">DED ${esc(e.ded)} — ${esc(e.name)}</option>`); });
        sel.innerHTML = Object.entries(by).map(([f, o]) => `<optgroup label="${esc(f)}">${o.join('')}</optgroup>`).join('') || '<option value="">Список экспедиций недоступен</option>';
        const cur = load('evepi.genExp', null); if (cur != null && sel.querySelector(`option[value="${cur}"]`)) sel.value = cur;
    }
    function onExp() {
        fillExp();
        const e = expList()[form.exp.value];
        const info = modal.querySelector('.gen-exp-info');
        if (!e) { info.textContent = ''; return; }
        store('evepi.genExp', form.exp.value);
        if (ESC_FAC[e.faction]) form.faction.value = ESC_FAC[e.faction];
        info.innerHTML = `Противник: <b>${FACTIONS[ESC_FAC[e.faction]] ? FACTIONS[ESC_FAC[e.faction]].n : esc(e.faction)}</b> · корабли через ворота: <b>${gateOf(e.ded).n}</b> (по таблице ворот DED — проверьте в игре)`;
    }
    form.exp.addEventListener('change', onExp);

    async function generate() {
        const say = (t) => { outEl.innerHTML = `<p class="bd-dim">${t}</p>`; };
        const goal = form.goal.value;
        const task = {};
        if (goal === 'earn') {
            task.kind = form.earn.value === 'anom' ? 'anom' : form.earn.value;
            task.mine = form.mine.value; task.explore = form.explore.value; task.haul = form.haul.value;
            const f = FACTIONS[form.faction.value];
            task.deal = f.deal; task.hit = f.hit;
            task.take = f.deal.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
            task.range = 'long'; task.prop = 'ab';
            if (task.kind === 'expedition') {
                const e = expList()[form.exp.value];
                if (!e) { say('Выберите экспедицию.'); return; }
                task.exp = e; task.gate = gateOf(e.ded);
            }
        } else {
            task.kind = 'pvp'; task.role = form.role.value;
            task.range = task.role === 'kite' || task.role === 'fleet' ? 'long' : 'short';
            task.prop = task.role === 'brawl' ? 'ab' : 'mwd';
            task.deal = [0.25, 0.25, 0.25, 0.25]; task.take = [0, 1, 2, 3]; task.hit = [2, 1, 3, 0];
            task.eclass = form.eclass.value;
            const en = form.enemy.value.trim();
            if (en) {
                await resolve([en]);
                const t = idOf(en) && await D.typeOf(idOf(en));
                if (!t) { say(`Корабль «${esc(en)}» не найден.`); return; }
                const shieldTank = (t.a[263] || 0) >= (t.a[265] || 0);
                const res = (shieldTank ? RES.shield : RES.armor).map((a) => t.a[a] || 1);
                task.hit = [0, 1, 2, 3].sort((a, b) => res[b] - res[a]);
                // танк — против оружия противника (по бонусам его корпуса)
                const ei = await shipInfo(idOf(en));
                const ef = ei && (ei.droneBoat && !ei.fam ? 'drone' : ei.fam && ei.fam[0]);
                const TAKE = { hybrid: [2, 1, 0, 3], projectile: [3, 2, 0, 1], energy: [0, 1, 2, 3], missile: [2, 1, 3, 0], drone: [1, 2, 3, 0] };
                if (TAKE[ef]) { task.take = TAKE[ef]; task.deal = [0, 1, 2, 3].map((d) => (d === task.take[0] ? 0.6 : d === task.take[1] ? 0.4 : 0)); }
                const ENAME = { hybrid: 'гибриды', projectile: 'снарядные', energy: 'лазеры', missile: 'ракеты', drone: 'дроны' };
                task.enemy = `${t.n}: ${shieldTank ? 'щит' : 'броня'}, слабее всего к ${DMG[task.hit[0]]}${ef ? `; оружие — ${ENAME[ef]}, танк против ${DMG[task.take[0]]} / ${DMG[task.take[1]]}` : ''}`;
                task.eclass = t.a[1547] >= 3 ? 'big' : t.a[1547] === 2 ? (t.g === 419 || t.g === 540 ? 'big' : 'cruiser') : 'frig';
            }
        }
        const cid = (document.getElementById('fits-char') || {}).value;
        let ctx;
        try {
            if (form.allv.checked || !cid) { say('Загружаю список навыков…'); ctx = { skills: await allSkillsV(), implants: [] }; }
            else { say('Загружаю навыки персонажа…'); ctx = await charSkills(cid); }
        } catch (e) { say('Не удалось получить навыки персонажа — отметьте «Без моих навыков» или войдите заново.'); return; }
        const own = form.ship.value.trim();
        let ships;
        if (own) ships = [own];
        else if (task.kind === 'pvp') ships = task.role === 'kite' ? SHIPS.kite : task.role === 'fleet' ? SHIPS.fleet : SHIPS[task.eclass];
        else if (task.kind === 'mine') ships = SHIPS[task.mine];
        else if (task.kind === 'expedition') ships = SHIPS[task.gate.list];
        else if (task.kind === 'haul') ships = SHIPS.haul;
        else ships = SHIPS[task.kind === 'explore' ? 'explore' : task.kind];
        await resolve(ships);
        const picked = [];
        for (const n of ships) {
            if (picked.length >= (own ? 1 : 3)) break;
            const id = idOf(n);
            if (!id) continue;
            if (!own && !(await canUse(id, ctx.skills))) continue;
            picked.push({ n, id });
        }
        if (!picked.length) { say(own ? `Корабль «${esc(own)}» не найден.` : 'Нет подходящих кораблей, на которых персонаж может летать. Попробуйте «Без моих навыков».'); return; }
        const results = [];
        for (const s of picked) {
            say(`Собираю фит: ${esc(s.n)}…`);
            const si = await shipInfo(s.id);
            if (!si) continue;
            const P = buildPlan(si, task);
            ctx.si = si;
            const res = await realize(s.id, P, ctx);
            const st = analyze(res, task);
            const title = { haul: task.haul === 'cargo' ? 'Перевозка (трюм)' : 'Перевозка', anom: 'Аномалии', mission: 'Миссии', expedition: task.exp ? `DED ${task.exp.ded}` : 'Экспедиция', mine: { ore: 'Руда', ice: 'Лёд', gas: 'Газ' }[task.mine], explore: 'Сканинг', pvp: { solo: 'Соло', brawl: 'Ближний бой', kite: 'Кайт', fleet: 'Флот' }[task.role] }[task.kind];
            const flyable = await canUse(s.id, ctx.skills);
            // ваши сохранённые фиты этого корабля — берём лучший и улучшаем его
            const mine = window.evepiFits ? window.evepiFits.list().filter((f) => parseText(f.text).ship.toLowerCase() === s.n.toLowerCase()) : [];
            if (mine.length) {
                say(`Улучшаю ваш фит: ${esc(s.n)}…`);
                const useCid = form.allv.checked ? '' : cid;
                const pref = task.kind === 'mine' ? 'mining' : task.kind === 'pvp' && task.role === 'kite' ? 'speed' : 'balance';
                const sts = await Promise.all(mine.map((f) => statsOfText(f.text, useCid).catch(() => null)));
                const ok = mine.map((f, i) => ({ f, st: sts[i] })).filter((x) => x.st);
                if (ok.length) {
                    const b0 = ok[0].st;
                    const best = ok.reduce((m, x) => (scoreOf(x.st, b0, PREFS[pref]) > scoreOf(m.st, b0, PREFS[pref]) ? x : m), ok[0]);
                    const im = await improveText(best.f.text, useCid, pref, (n, t) => say(`Улучшаю ваш фит ${esc(s.n)}: проверено ${n} из ~${t}`));
                    results.push({ s, st: im.after, text: im.text, flyable, based: parseText(best.f.text).title || 'без названия', changes: im.changes });
                }
            }
            results.push({ s, si, res, st, text: eft(s.n, `Ген: ${title}`, res), flyable });
        }
        render(results, task);
    }
    function render(results, task) {
        const fac = ['anom', 'mission', 'expedition'].includes(task.kind) ? `${task.exp ? `${esc(task.exp.name)} (DED ${task.exp.ded}) · корабли: ${task.gate.n} · ` : ''}урон по противнику: ${task.hit.map((d) => DMG[d]).join(' / ')}, танк против: ${task.take.slice(0, 2).map((d) => DMG[d]).join(' / ')}` : '';
        outEl.innerHTML = `${task.enemy ? `<p class="gen-hint">${esc(task.enemy)}</p>` : ''}${fac ? `<p class="gen-hint">${fac}</p>` : ''}
            ${results.map((x, i) => {
                const st = x.st;
                const cell = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
                const short = st.cpu[0] > st.cpu[1] + 1e-6 || st.pg[0] > st.pg[1] + 1e-6;
                return `<article class="gen-card" data-i="${i}">
                <header><img src="https://images.evetech.net/types/${x.s.id}/render?size=64" alt="" width="48" height="48">
                    <div><b>${esc(x.s.n)}</b><small>${x.flyable ? '' : 'персонаж пока не может летать · '}${short ? '<span class="gen-bad">не хватает ЦПУ/реактора</span>' : 'фит встаёт'}</small></div></header>
                <div class="gen-stats">
                    ${st.dps ? cell('Урон', `${fmt(st.dps)} dps`) : ''}${st.range ? cell('Дальность', st.range) : ''}
                    ${st.mining ? cell('Копка', `${fmt(st.mining, 1)} м³/мин`) : ''}
                    ${cell('Запас прочности', `${fmt(st.ehp)} ед.`)}${st.rep ? cell('Ремонт', `${fmt(st.rep, 1)} ед./с`) : st.passive > 5 ? cell('Пассивный щит', `${fmt(st.passive, 1)} ед./с`) : ''}
                    ${cell('Накопитель', st.cap.stable ? 'стабилен' : '<span class="gen-bad">не стабилен</span>')}
                    ${cell('Скорость', `${fmt(st.vel)} м/с`)}${cell('Разгон до варпа', `${fmt(st.align, 1)} с`)}
                    ${task.kind === 'haul' ? cell('Варп', `${fmt(st.warp, 2)} а.е./с`) + cell('Трюм', `${fmt(st.cargo)} м³`) : ''}
                    ${cell('ЦПУ', `${fmt(st.cpu[0], 1)} / ${fmt(st.cpu[1], 1)}`)}${cell('Реактор', `${fmt(st.pg[0], 1)} / ${fmt(st.pg[1], 1)}`)}
                </div>
                ${x.based ? `<div class="gen-based">На основе вашего фита «${esc(x.based)}»: ${x.changes.length ? `замен ${x.changes.length}<ol>${x.changes.map((c) => `<li>${esc(c.from)} → <b>${esc(c.to)}</b> — ${esc(whyText(c.before, c.after))}</li>`).join('')}</ol>` : 'лучше не нашлось — ваш фит уже оптимален среди доступных модулей'}</div>` : ''}
                <details class="gen-bon"><summary>Бонусы корабля</summary><div data-bonus-ship="${x.s.id}"></div></details>
                <pre class="gen-eft">${esc(x.text)}</pre>
                <footer><button type="button" class="bd-link" data-gen-save="${i}">Сохранить в фиты</button><button type="button" class="bd-link" data-gen-copy="${i}">Копировать</button></footer>
            </article>`;
            }).join('')}
            <p class="bd-dim gen-foot">Цифры — точный расчёт по игровым данным с включёнными модулями. Генератор собирает фит по проверенным схемам и подгоняет под навыки и ЦПУ/реактор — перед вылетом проверьте фит в игре.</p>`;
        if (window.evepiShipBonus) window.evepiShipBonus.fill(outEl);
        outEl.onclick = async (e) => {
            const s = e.target.closest('[data-gen-save]'); const c = e.target.closest('[data-gen-copy]');
            if (s && window.evepiFits) { window.evepiFits.add(results[+s.dataset.genSave].text, { folder: 'gen' }); s.textContent = 'Сохранено в «Сгенерированные» ✓'; }
            if (c) { try { await navigator.clipboard.writeText(results[+c.dataset.genCopy].text); c.textContent = 'Скопировано ✓'; } catch (err) { /* */ } }
        };
    }
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const go = form.querySelector('.gen-go'); go.disabled = true;
        generate().catch((err) => { outEl.innerHTML = `<p class="bd-dim">Ошибка: ${esc(err && err.message || err)}</p>`; }).finally(() => { go.disabled = false; });
    });
}());
