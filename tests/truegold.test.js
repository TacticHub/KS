/* TG6-TG8 costs, Town Center requirements, AI match. Run: node tests/truegold.test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const s = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const { D, R, cost, steps } = new Function(s.slice(s.indexOf('const TG_COST_DATA = ['), s.indexOf('const TG_SOURCE_DATA')) + ';return { D: TG_COST_DATA, R: TG_TC_REQS, cost: tgHighCost, steps: tgSteps };')();
let n = 0; const t = (d, f) => { f(); n++; console.log('ok - ' + d); };
const c = (...a) => { const x = cost(...a); return [x.tg, x.ttg]; };
t('tier totals match published totals', () => { assert.deepStrictEqual([c('all', 5, 6), c('all', 6, 7), c('all', 7, 8)], [[3105, 197], [3726, 293], [3726, 414]]); });
t('TG1-TG8 grand total', () => { const low = D.reduce((a, r) => a + 5 * (r.tg1 + r.tg2 + r.tg3 + r.tg4 + r.tg5), 0); assert.strictEqual(low + cost('all', 5, 8).tg, 29927); assert.strictEqual(cost('all', 5, 8).ttg, 904); });
t('Town Center path matches published minimums (60, 188, 389)', () => assert.deepStrictEqual([6, 7, 8].map(x => cost('tcpath', 5, x).ttg), [60, 188, 389]));
t('path steps add up', () => { assert.deepStrictEqual(c('tcpath', 6, 7), [1710, 128]); assert.deepStrictEqual(c('tcpath', 7, 8), [2241, 201]); });
t('Embassy is required at every tier', () => { for (let i = 2; i <= 8; i++) assert.strictEqual(R[i][0], 'Embassy'); });
t('AI knows the same costs and requirements', () => { const ai = s.slice(s.indexOf('TG6-TG8 COSTS (#'), s.indexOf('Super Refinement Planner (pick')); D.forEach(r => { assert(ai.includes(r.building)); ['tg6', 'tg7', 'tg8'].forEach(k => assert(ai.includes(k.toUpperCase() + ' ' + r[k].join('+')), r.building + k)); }); for (let i = 2; i <= 8; i++) assert(ai.includes(`Embassy TG${i - 1} + ${R[i][1]} TG${i - 1}`)); });
t('old text is gone and links have targets', () => { ['not listed here yet', 'Arrives in Kingdom 1625 Dec 21'].forEach(x => assert(!s.includes(x), x)); ['tg-upgrade-cost-reference-truegold', 'tg-regular-costs', 'tg-tempered-costs', 'tg-step-costs', 'tg-tc-requirements', 'tg-super-refinement-planner'].forEach(x => assert.strictEqual(s.split('id="' + x + '"').length, 2, x)); });
t('steps match Kingdom 1625 upgrade screens (Dec 29, 2026)', () => { [['Town Center', 'tg7', [240, 15]], ['Embassy', 'tg7', [60, 3]], ['Command Center', 'tg6', [40, 2]], ['War Academy', 'tg6', [90, 4]]].forEach(x => assert.deepStrictEqual(steps(x[0], x[1]).each, x[2], x[0])); });
t('last steps match the database and the AI', () => { const L = { 'Town Center': [[100, 20], [120, 30], [120, 40]], Embassy: [[25, 5], [30, 7], [30, 10]], 'Command Center': [[20, 4], [24, 6], [24, 8]], Infirmary: [[20, 4], [24, 6], [24, 8]] }; D.forEach(r => ['tg6', 'tg7', 'tg8'].forEach((k, i) => { const x = steps(r.building, k); assert.deepStrictEqual(x.last, (L[r.building] || [[45, 9], [54, 13], [54, 18]])[i], r.building + k); assert(s.includes(`${k.toUpperCase()} ${x.each.join('+')} then ${x.last.join('+')}`)); })); });
console.log(n + ' passed');
