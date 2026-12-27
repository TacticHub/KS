/* Castle Battle + Recovery Planner. Run: node tests/castle.test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const s = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const a = s.indexOf('function recoveryPlan('), plan = new Function(s.slice(a, s.indexOf('\n}\n', a) + 2) + ';return recoveryPlan;')();
let n = 0; const t = (d, f) => { f(); n++; console.log('ok - ' + d); };
t('100,000 eligible, 50 orders, gems = 90%', () => assert.deepStrictEqual(plan({ eligible: 100000, orders: 50, gems: true }).triage, { rate: 90, recovered: 90000, lost: 10000, orders: 50 }));
t('base only = 30%', () => assert.strictEqual(plan({ eligible: 1000 }).triage.recovered, 300));
t('orders capped at 50, never above 90%', () => assert.strictEqual(plan({ eligible: 1000, orders: 400, gems: true }).triage.rate, 90));
t('blank stays unknown, not zero', () => assert.deepStrictEqual(plan({ capacity: 100, wounded: null, eligible: null }), { infirmary: null, triage: null }));
t('zero is a real answer', () => assert.strictEqual(plan({ eligible: 0 }).triage.recovered, 0));
t('bad input stays unknown', () => assert.deepStrictEqual(plan({ capacity: 0, wounded: 5, eligible: -4 }), { infirmary: null, triage: null }));
t('Infirmary full and over capacity', () => { assert.deepStrictEqual(plan({ capacity: 100, wounded: 120 }).infirmary, { free: 0, pct: 120, full: true }); assert.strictEqual(plan({ capacity: 200, wounded: 50 }).infirmary.free, 150); });
t('tab is wired everywhere', () => { assert(s.includes('<section id="castle-battle" class="tab-panel">')); assert(s.includes("{ id: 'castle-battle',")); assert(s.includes("'castle-battle': 'cas'")); assert.strictEqual(s.split('<a href="#castle-battle" style="display').length, 2); });
t('every #castle / recovery link has a target', () => { for (const m of s.matchAll(/["'](#(?:castle-|troop-recovery|recovery-)[a-z0-9-]*)["']/g)) assert(s.includes('id="' + m[1].slice(1) + '"'), m[1]); });
t('AI and page agree on key facts', () => { const ai = s.slice(s.indexOf('CASTLE BATTLE AND TROOP RECOVERY ('), s.indexOf('WAR ACADEMY (LIVE')); ['2.5 hours in a row', '70%', '30 minutes', '8/12/15/20%', 'per ALLIANCE'].forEach(x => assert(ai.includes(x), x)); });
t('no unverified turret numbers published', () => assert(!/2% casualt|every 4 minutes|once per minute/i.test(s)));
console.log(n + ' passed');
