/* Your Role. Run: node tests/roles.test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const s = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const k = s.indexOf('var KVK_PREP = {'), kvk = s.slice(k, s.indexOf('\n};', k) + 3);
const heroes = s.slice(s.indexOf('const HERO_DATA = ['), s.indexOf('// Hero facts for the AI'));
const r0 = s.indexOf('const GEAR_ORDER = ['), code = s.slice(r0, s.indexOf('\n(function () {', r0));
const X = new Function(kvk + heroes + code + ';return { ROLES, GEAR_ORDER, roleHeroes, roleSave, roleRows, roleKnowledge, HERO_DATA, KVK_PREP };')();
let n = 0; const t = (d, f) => { f(); n++; console.log('ok - ' + d); };
t('7 roles, Rally Joiner first', () => { assert.strictEqual(X.ROLES.length, 7); assert.strictEqual(X.ROLES[0].id, 'joiner'); });
t('every role has every section filled in', () => X.ROLES.forEach(r => { assert.strictEqual(r.first.length, 3); X.roleRows(r).forEach(x => { assert(x[1] && !/undefined|null/.test(x[1]), r.id + ' ' + x[0]); }); r.heroes.forEach(h => assert(X.roleHeroes(h[1]).length, r.id)); }));
t('no Hero name or prep day is typed into a role', () => { const txt = JSON.stringify(X.ROLES); X.HERO_DATA.forEach(h => assert(!txt.includes(h.name), h.name)); assert(!/\bDays? [1-5]\b/.test(txt)); });
t('joiner save days match the KvK tab', () => assert.strictEqual(X.roleSave(X.ROLES[0]), 'Training speedups (Day 4), Hero Shards (Days 2, 3), Charm materials (Days 1, 3, 4).'));
t('joiners are never sent to weapons or gear first', () => { const j = X.ROLES[0]; assert(/^Last\./.test(j.gear)); assert(/Widgets/.test(j.skip)); ['widgets', 'govGear', 'forgehammers'].forEach(x => assert(!j.save.includes(x))); });
t('Hero lists stay legal: leaders are Legendary, farm is gathering only', () => { const by = Object.fromEntries(X.HERO_DATA.map(h => [h.name, h])); ['rally', 'defender'].forEach(w => X.roleHeroes(w).split(', ').forEach(x => assert.strictEqual(by[x].rarity, 'Legendary'))); assert.deepStrictEqual(X.roleHeroes('gather').split(', ').sort(), ['Edwin', 'Forrest', 'Olive', 'Seth']); });
t('role gear order exists', () => X.ROLES.forEach(r => r.gearId && assert(X.GEAR_ORDER.some(g => g.id === r.gearId))));
t('links inside roles have targets', () => { for (const m of JSON.stringify(X.ROLES).matchAll(/href=\\"#([a-z-]+)/g)) assert(s.includes('id="' + m[1] + '"'), m[1]); });
t('Ask AI gets the same roles, without HTML', () => { const a = X.roleKnowledge(); X.ROLES.forEach(r => assert(a.includes('\n' + r.name + ': '))); assert(!/<[a-z]/i.test(a)); assert(a.includes('Bear Hunt leader = Archer, then Cavalry, then Infantry')); assert(s.includes('heroKnowledge() + roleKnowledge()')); });
t('tab is wired', () => { assert(s.includes("{ id: 'your-role',")); assert(s.includes("'your-role': 'yr'")); assert(s.includes('<a href="#your-role" style="display')); });
console.log(n + ' passed');
