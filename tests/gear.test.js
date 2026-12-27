/* Gear & Charms. Run: node tests/gear.test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const s = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const a = s.indexOf('const CHARM_LEVELS = ['), { plan, L } = new Function(s.slice(a, s.indexOf('\n}\n', a) + 2) + ';return { plan: charmPlan, L: CHARM_LEVELS };')();
const page = s.slice(s.indexOf('<section id="gear-charms"'), s.indexOf('<section id="troops"'));
let n = 0; const t = (d, f) => { f(); n++; console.log('ok - ' + d); };
t('one Charm 0 to 22 matches the published total', () => { const p = plan(1, 0, 22); assert.deepStrictEqual([p.guides, p.designs, p.gain], [10880, 19200, 99]); });
t('one Charm 0 to 11 matches the published total', () => { const p = plan(1, 0, 11); assert.deepStrictEqual([p.guides, p.designs], [2025, 2700]); });
t('all 18 to 22 matches the published total', () => { const p = plan(18, 0, 22); assert.deepStrictEqual([p.guides, p.designs], [195840, 345600]); });
t('Kingshot Mastery example: one 3 to 5 vs three 3 to 4', () => { assert.deepStrictEqual(plan(1, 3, 5), { guides: 180, designs: 300, each: 9, gain: 9 }); assert.deepStrictEqual(plan(3, 3, 4), { guides: 240, designs: 300, each: 3, gain: 9 }); });
t('bad input gives no estimate', () => [[0, 1, 2], [19, 1, 2], [1, 5, 5], [1, 6, 5], [1, 0, 23], [1, null, 5], [1.5, 1, 2]].forEach(x => assert.strictEqual(plan(...x), null)));
t('23 levels, stats always rise', () => { assert.strictEqual(L.length, 23); L.forEach((x, i) => i && assert(x[2] > L[i - 1][2])); });
t('prep days are never typed on the page, only read from KVK_PREP', () => { assert(!/\bDays? [1-5]\b/.test(page.replace(/Day 617/g, ''))); assert(s.includes("row('Governor Charms', S.charms)")); });
t('every link inside the page has a target', () => { for (const m of page.matchAll(/href="#([a-z0-9-]+)"/g)) assert(s.includes('id="' + m[1] + '"'), m[1]); });
t('tab is wired', () => { assert(s.includes("{ id: 'gear-charms',")); assert(s.includes("'gear-charms': 'gch'")); assert(s.includes('<a href="#gear-charms" style="display')); });
t('Infusion stays out of the planner, the Advisor and the prep data', () => { const js = fs.readFileSync(path.join(__dirname, '../advisor/advisor.js'), 'utf8'); assert(!/infusion/i.test(js)); const k = s.indexOf('var KVK_PREP = {'); assert(!/infusion/i.test(s.slice(k, s.indexOf('\n};', k)))); });
t('AI agrees with the page', () => { const ai = s.slice(s.indexOf('GEAR AND CHARMS (tab'), s.indexOf('WAR ACADEMY (LIVE')); ['TC 22', 'TC 25', '18 slots, no set bonus', 'Cloak, Breeches', 'Hood, Necklace', 'Ring, Staff', 'NOT in Kingdom 1625 yet'].forEach(x => assert(ai.includes(x), x)); });
t('castle page no longer tells other alliances to fill the garrison', () => { assert(!s.includes('the others fill its garrison')); assert(s.includes('Join one of the larger battling alliances before the fight')); assert(s.includes('KINGDOM 1625 PLAN: members of smaller 1625 alliances join')); });
console.log(n + ' passed');
