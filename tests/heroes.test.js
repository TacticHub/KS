/* Hero data + Governor Advisor regression test. Run: node tests/heroes.test.js
 * EXPECT is written out by hand on purpose: if someone edits HERO_DATA, this must be updated deliberately. */
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..'), s = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const A = require(path.join(root, 'advisor/advisor.js'));
const block = (a, b) => s.slice(s.indexOf(a), s.indexOf(b));
const { H, know } = new Function(block('const HERO_DATA = [', '// ── TRAINING PLANNER ──') + ';return { H: HERO_DATA, know: heroKnowledge() };')();
const KVK = new Function(s.slice(s.indexOf('var KVK_PREP = {'), s.indexOf('\n};', s.indexOf('var KVK_PREP = {')) + 3) + ';return KVK_PREP;')();
const by = Object.fromEntries(H.map(h => [h.id, h]));
let n = 0; const t = (d, f) => { f(); n++; console.log('ok - ' + d); };

// id: [name, gen, rarity, class, shard source must include, first skill, weapon type or null, general shards ok]
const L = 'Legendary', E = 'Epic', R = 'Rare', I = 'Infantry', C = 'Cavalry', X = 'Archer';
const EXPECT = {
  jabel: ['Jabel', 1, L, C, 'Sign-in', 'Rally Flag', 'defender', true], quinn: ['Quinn', 1, E, X, 'Recruitment', 'Sixth Sense', null, true],
  howard: ['Howard', 1, E, I, 'Conquest', "Defenders' Edge", null, true], chenko: ['Chenko', 1, E, C, 'Path of Growth', 'Stand of Arms', null, true],
  gordon: ['Gordon', 1, E, C, 'Alliance Championship', 'Super Nutrients', null, true], seth: ['Seth', 1, R, I, 'Conquest', 'Burnished Iron', null, true],
  diana: ['Diana', 1, E, X, 'Desert Trial', 'Iron Constitution', null, true], olive: ['Olive', 1, R, X, 'Conquest', 'Green Thumb', null, true],
  forrest: ['Forrest', 1, R, I, 'Conquest', 'Woodland Inheritor', null, true], edwin: ['Edwin', 1, R, C, 'Conquest', 'Demolitions Expert', null, true],
  yeonwoo: ['Yeonwoo', 1, E, X, 'Oasis', 'On Guard', null, true], amane: ['Amane', 1, E, X, 'Oasis', 'Tri-Phalanx', null, true],
  fahd: ['Fahd', 1, E, C, 'Oasis', 'Desert Eclipse', null, true], saul: ['Saul', 1, L, X, 'Hero Roulette', 'Taskforce Training', 'defender', true],
  helga: ['Helga', 1, L, I, 'VIP', 'Oath of Guardian', 'rally', false], amadeus: ['Amadeus', 1, L, I, 'VIP', 'Battle Ready', 'rally', false],
  zoe: ['Zoe', 2, L, I, 'Hero Roulette', 'Sundering Wound', 'defender', true], hilde: ['Hilde', 2, L, C, 'Strongest Governor', 'Noble Path', 'defender', true],
  marlin: ['Marlin', 2, L, X, 'Hall of Heroes', 'Wild Card', 'rally', true], petra: ['Petra', 3, L, C, 'Hero Roulette', 'Evil Eye', 'rally', true],
  eric: ['Eric', 3, L, I, 'Hall of Heroes', 'Holy Warrior', 'defender', true], jaeger: ['Jaeger', 3, L, X, 'Hero Rally', 'The Tempest', 'defender', true],
  alcar: ['Alcar', 4, L, I, 'Kingdom of Power', 'Rescuing Hands', 'defender', true], margot: ['Margot', 4, L, C, 'Hall of Heroes', 'Warbringer', 'rally', true],
  rosa: ['Rosa', 4, L, X, 'Hero Roulette', 'Chaos Gambit', 'rally', true], longfei: ['Long Fei', 5, L, I, 'Hero Roulette', 'Mighty Paragon', 'defender', true],
  thrud: ['Thrud', 5, L, C, 'Hero Rally', 'Battle Hunger', 'rally', true], vivian: ['Vivian', 5, L, X, 'Hall of Heroes', 'Crouching Tiger', 'defender', true],
  triton: ['Triton', 6, L, I, 'Hall of Heroes', 'Command of Power', 'defender', true], sophia: ['Sophia', 6, L, C, 'Hero Roulette', 'Arcane Pact', 'defender', true], yang: ['Yang', 6, L, X, 'Strongest Governor', 'Avalanche', 'rally', true],
  charles: ['Charles', 7, L, I, 'Strongest Governor', 'Intimidation', 'defender', true], ava: ['Ava', 7, L, C, 'Hall of Heroes', 'Dissolution', 'rally', true], 'wee-woo': ['Wee & Woo', 7, L, X, 'Hero Roulette', 'Artillerymen', 'defender', true],
  diego: ['Diego', 8, L, I, 'Hero Roulette', 'Defensive Guidance', 'defender', true], liz: ['Liz', 8, L, C, 'Strongest Governor', 'Alloyed Agent', 'defender', true], luna: ['Luna', 8, L, X, 'Hall of Heroes', 'Driving Light', 'rally', true],
  lotte: ['Lotte', 9, L, I, 'Hall of Heroes', 'Indefatigable', 'defender', true], bayar: ['Bayar', 9, L, C, 'Hero Roulette', 'Verdict of Sin', 'rally', true], theia: ['Theia', 9, L, X, 'Strongest Governor', 'Forest Snare', 'defender', true]
};
t('roster is exactly the expected 40', () => assert.deepStrictEqual(H.map(h => h.id).sort(), Object.keys(EXPECT).sort()));
Object.keys(EXPECT).forEach(id => t(EXPECT[id][0] + ': identity, rarity, class, source, first skill, weapon, shards', () => {
  const h = by[id], e = EXPECT[id];
  assert.deepStrictEqual([h.name, h.generation, h.rarity, h.troopType, h.firstSkill.name, h.exclusiveWeapon ? h.exclusiveWeapon.type : null, h.generalShards], [e[0], e[1], e[2], e[3], e[5], e[6], e[7]]);
  assert(h.acquisitionMethod.includes(e[4]), h.acquisitionMethod);
  assert.strictEqual(/roulette/i.test(h.acquisitionMethod), e[4] === 'Hero Roulette');
  assert.strictEqual(h.exclusiveWeapon === null, h.rarity !== 'Legendary');
  assert(h.expeditionSkills.startsWith(h.firstSkill.name), 'first skill listed first');
  assert(!/\b(he|she|him|his|her|hers)\b/i.test(JSON.stringify(h)), 'gendered pronoun');
  ['pvpRating', 'pveRating', 'bearRating', 'f2pRating'].forEach(k => assert((h.generation > 5 ? /^-$/ : /^[SABCD]$/).test(h[k]), k));
  ['f2p', 'midSpender', 'whale'].forEach(k => { const v = h.starTarget[k]; assert(v === null || (v >= 0 && v <= 5)); });
}));
t('Rob\'s calls: Vivian 4-5 star, Margot rated at max stars', () => { assert.deepStrictEqual(by.vivian.starTarget, { f2p: 4, midSpender: 5, whale: 5 }); assert.deepStrictEqual([by.margot.pvpRating, by.margot.bearRating, by.margot.bearJoinRating], ['S', 'A', 'A']); });
t('joiners', () => {
  const j = u => H.filter(h => h.generation < 6 && h.joiner === u).map(h => h.id).sort();
  assert.deepStrictEqual(j('offense'), ['amadeus', 'amane', 'chenko', 'margot', 'vivian', 'yeonwoo']);
  assert.deepStrictEqual(j('defense'), ['fahd', 'gordon', 'hilde', 'howard', 'quinn', 'saul']);
});
t('AI rules come from the data', () => { assert(/cannot be used on: Helga, Amadeus|cannot be used on: Amadeus, Helga/.test(know)); assert(/PvP attack joiners:[^\n]*Vivian/.test(know)); H.forEach(h => assert(know.includes('\n' + h.name + ' | Gen ' + h.generation), h.name)); });

const COLOR = { Legendary: 'orange', Epic: 'purple', Rare: 'blue' };
const scan = (list, held) => {
  const entries = list.map(([id, stars, locked]) => ({ kind: 'hero_card', troop_class: by[id].troopType, rarity_color: COLOR[by[id].rarity], season_badge: 'S' + by[id].generation, level_text: String(60 + stars * 4), stars_full: stars, stars_partial: false, locked: !!locked, shard_progress_text: '', confidence: 'high' }));
  const screens = [{ image_index: 0, screen_type: 'heroes', entries }];
  let x = A.buildSnapshot(screens, {}, H); const pick = {};
  x.heroes.forEach((h, i) => { if (h.ambiguous) pick[h.id] = by[list[i][0]].name; });
  x = A.buildSnapshot(screens, { heroes: pick }, H);
  if (held !== 0) { x.values.shardMythic = { value: held || 40, conf: 'high' }; x.values.shardEpic = { value: 30, conf: 'high' }; }
  return x;
};
const run = (list, spend, goal, held, roles) => A.evaluate(scan(list, held), goal, spend, KVK, H, roles);
const spendText = r => JSON.stringify([...r.first, ...r.next].filter(c => c.key === 'heroes'));
const each = f => ['f2p', 'mid', 'big'].forEach(sp => ['kvk', 'progression'].forEach(g => f(sp, g)));
H.forEach(h => t('Advisor on ' + h.name + ' at 2 stars, all spend levels and goals', () => each((sp, g) => {
  const r = run([[h.id, 2]], sp, g), txt = spendText(r), key = sp === 'big' ? 'whale' : sp === 'mid' ? 'midSpender' : 'f2p', target = h.starTarget[key];
  const keys = r.confirm.map(c => c.key);
  if (h.generation > 5) { assert.strictEqual(txt, '[]'); assert(keys.includes('futureHeroes')); assert(!keys.includes('unknownTarget')); return; }
  if (target > 2 && h.generalShards) assert(txt.includes(h.name)); else assert.strictEqual(txt, '[]', h.name + ' must not get a spending card');
  if (target > 2 && !h.generalShards) { assert(keys.includes('ownShards')); assert(/can't be used on/.test(r.confirm.find(c => c.key === 'ownShards').why)); }
  if (target === null && h.rarity === 'Legendary') assert(keys.includes('unknownTarget')); else assert(!keys.includes('unknownTarget'));
})));
t('mixed roster: shards only pointed at eligible Heroes', () => each((sp, g) => {
  const r = run([['amadeus', 2], ['longfei', 2], ['vivian', 2], ['thrud', 2], ['saul', 2], ['rosa', 2], ['alcar', 2]], sp, g), x = spendText(r);
  assert(/work on Vivian, (Alcar, Rosa|Rosa, Alcar)/.test(x)); ['Amadeus', 'Long Fei', 'Thrud', 'Saul'].forEach(k => assert(!x.includes(k), k));
}));
t('Mythic shards are never pointed at Epic Heroes', () => assert(!/Mythic shards work on[^.]*Chenko/.test(spendText(run([['chenko', 2], ['rosa', 2]], 'f2p', 'kvk')))));
t('locked Heroes: no spending card, general shards explained', () => { const r = run([['thrud', 0, true]], 'mid', 'kvk'); assert.strictEqual(spendText(r), '[]'); assert(/can't unlock/.test(r.confirm.find(c => c.key === 'lockedHeroes').why)); });
t('at or above target: nothing to buy', () => assert.strictEqual(spendText(run([['rosa', 5]], 'big', 'kvk')), '[]'));
t('Gen 1 orange Infantry card asks Amadeus or Helga', () => { const c = { kind: 'hero_card', troop_class: 'Infantry', rarity_color: 'orange', season_badge: 'S1', level_text: '80', stars_full: 3 }; const h = A.buildSnapshot([{ image_index: 0, screen_type: 'heroes', entries: [c] }], {}, H).heroes[0]; assert(h.ambiguous); assert.deepStrictEqual(h.candidates.sort(), ['Amadeus', 'Helga']); });
t('"Max widget" is never read as 5 stars', () => assert.strictEqual(A.targetStars({ recommendedInvestment: { f2p: 'Max widget' } }, 'f2p').stars, null));
t('stale guide copy is gone', () => ['Wounded troops heal for free', '(always free)', 'in hospital</strong>', 'overflow = permanent', 'capacity should always exceed', 'Stage-based solo', 'no other primary source', 'Quinn/Amadeus', 'Petra/Diana', 'Fahd/Jabel', 'PvP shields outside of KvK', 'Zoe, Jabel, Quinn, and Marlin', 'S-Tier: Amadeus', 'does nothing when leading'].forEach(x => assert(!s.includes(x), x)));
t('Advisor cache tag matches its rules date (bump both together)', () => { const js = fs.readFileSync(path.join(root, 'advisor/advisor.js'), 'utf8'); const d = /RULES_VERSION = '(\d{4})-(\d\d)-(\d\d)/.exec(js); assert(s.includes("var v = '" + d[1] + d[2] + d[3])); });
t('every inline script on the page parses', () => { const vm = require('vm'); let c = 0; for (const m of s.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) { if (/type="(?!text\/javascript|module)/.test(m[1])) continue; new vm.Script(m[2]); c++; } assert(c >= 5); });
t('note boxes wrap links and bold text in a span (bare ones become side-by-side columns on phones)', () => {
  for (const m of s.matchAll(/<div class="wa-placeholder-note"[^>]*>([\s\S]*?)<\/div>/g)) {
    let depth = 0;
    for (const x of m[1].matchAll(/<(\/?)(span|a|strong|em)\b/g)) {
      if (x[2] === 'span') depth += x[1] ? -1 : 1; else assert(x[1] || depth > 0, m[1].slice(0, 80));
    }
  }
});
console.log(n + ' passed');
