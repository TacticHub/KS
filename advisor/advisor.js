/*
 * Kingdom 1625 Governor Advisor
 * Loaded on demand when the Governor Advisor tab opens.
 *
 * Answers one question: what should this governor focus on BUYING -
 * for KvK prep, or for natural progression?
 *
 *   1. The player picks screenshots; they are shrunk in the browser.
 *   2. The Worker (/advisor/extract) asks gpt-4.1 to TRANSCRIBE them:
 *      icons, counts, gear pieces, hero cards - text only, no math.
 *   3. Everything below does the math and the advice (deterministic and
 *      tested), using the guide's own data: KVK_PREP (prep points, days,
 *      chest targets) and HERO_DATA (generations, recommended stars).
 * Screenshots are never stored. Only the transcription can be saved,
 * and only in this browser.
 */
(function (root) {
  'use strict';

  /* ================= CORE (no DOM - also used by tests) ================= */

  var RULES_VERSION = '2026-12-27.4';
  var NAMES = {
    gems: 'Gems', truegold: 'Truegold', truegoldDust: 'Truegold Dust', heroXp: 'Hero XP',
    stamina: 'Governor Stamina', petFood: 'Pet Food', bread: 'Bread', wood: 'Wood', stone: 'Stone', iron: 'Iron', gold: 'Gold',
    spGeneral: 'General speedups', spConstruction: 'Construction speedups', spResearch: 'Research speedups',
    spTraining: 'Training speedups', spHealing: 'Healing speedups', spLearning: 'Learning speedups',
    mithril: 'Mithril', forgehammer: 'Forgehammers', widget: 'Widgets', advTaming: 'Advanced Taming Marks', commonTaming: 'Common Taming Marks',
    shardMythic: 'General Mythic Hero Shards', shardEpic: 'General Epic Hero Shards', shardRare: 'General Rare Hero Shards',
    portraitMythic: 'Hero-specific Mythic shards', portraitEpic: 'Hero-specific Epic shards', portraitRare: 'Hero-specific Rare shards',
    satin: 'Satin', gildedThreads: 'Gilded Threads', artisansVision: "Artisan's Vision", gearXp: 'Hero Gear enhancement XP'
  };
  var ICON_KEY = {
    gems: 'gems', truegold_nugget: 'truegold', truegold_dust_pile: 'truegoldDust', hero_xp_potion: 'heroXp',
    stamina_meat: 'stamina', pet_food: 'petFood', bread: 'bread', wood: 'wood', stone: 'stone', iron: 'iron', gold_coins: 'gold',
    speedup_general: 'spGeneral', speedup_construction: 'spConstruction', speedup_training: 'spTraining',
    speedup_research: 'spResearch', speedup_healing: 'spHealing', speedup_learning: 'spLearning',
    mithril: 'mithril', forgehammer: 'forgehammer', widget: 'widget', adv_taming_mark: 'advTaming', common_taming_mark: 'commonTaming',
    satin: 'satin', gilded_threads: 'gildedThreads', artisans_vision: 'artisansVision', gear_enhancement_xp: 'gearXp'
  };
  var SHARD_RARITY = { orange: 'Mythic', purple: 'Epic', blue: 'Rare' };
  var HERO_RARITY = { orange: 'Legendary', purple: 'Epic', blue: 'Rare' };
  var COLOR_RANK = { grey: 0, green: 1, blue: 2, purple: 3, orange: 4, red: 5, none: -1 };
  var COLOR_WORD = { grey: 'grey', green: 'green', blue: 'blue', purple: 'purple (Epic)', orange: 'orange', red: 'red', none: 'unknown' };
  var SPEEDUP_KEYS = ['spGeneral', 'spConstruction', 'spResearch', 'spTraining', 'spHealing', 'spLearning'];
  var ALWAYS_CONFIRM = { truegold: 1, truegoldDust: 1 };
  var CONF_RANK = { high: 2, medium: 1, low: 0 };
  var SLOT_ROW = { top_left: 'top', top_right: 'top', middle_left: 'middle', middle_right: 'middle', bottom_left: 'bottom', bottom_right: 'bottom' };

  function parseNumber(text) {
    var t = String(text == null ? '' : text).replace(/\s+/g, '').replace(/,/g, '');
    if (!t) return null;
    var m = /^(\d+(?:\.\d+)?)([KMB])?$/i.exec(t);
    if (!m) return null;
    var mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1;
    return { value: Math.round(parseFloat(m[1]) * mult), approx: !!m[2] };
  }
  function parseDuration(text) {
    var t = String(text == null ? '' : text).toLowerCase();
    var re = /(\d+(?:\.\d+)?)\s*(day|d\b|hr|hour|h\b|min|m\b)/g, m, total = 0, found = false;
    while ((m = re.exec(t))) {
      found = true;
      var n = parseFloat(m[1]), u = m[2];
      total += u.indexOf('d') === 0 ? n * 1440 : (u.indexOf('h') === 0 ? n * 60 : n);
    }
    return found ? Math.round(total) : null;
  }
  function parseDenomination(text) {
    var t = String(text == null ? '' : text).trim();
    if (!t) return 1;
    var n = parseNumber(t);
    return n ? n.value : null;
  }
  function worse(a, b) { return CONF_RANK[a] <= CONF_RANK[b] ? a : b; }
  function squash(s) { return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase(); }

  /*
   * Overlapping screenshots repeat tiles and cards. The same item can't
   * appear twice in ONE screenshot unless it really is two items, so for
   * each signature we keep the highest count seen in any single image.
   */
  function dedupe(list, sigOf) {
    var perImage = {}, order = [], first = {};
    list.forEach(function (x) {
      var sig = sigOf(x), k = sig + '@' + x._img;
      if (!(sig in first)) { first[sig] = []; order.push(sig); }
      perImage[k] = (perImage[k] || 0) + 1;
      if (first[sig].length < perImage[k]) first[sig].push(x);
    });
    var out = [], dropped = list.length;
    order.forEach(function (sig) { out = out.concat(first[sig]); });
    return { items: out, duplicates: dropped - out.length };
  }

  function starsOf(c) { return (c.stars_full || 0) + (c.stars_partial ? 0.5 : 0); }

  function heroCandidates(card, heroData) {
    var gen = parseInt(String(card.season_badge || '').replace(/\D/g, ''), 10);
    if (!gen || !heroData) return [];
    var cls = String(card.troop_class || '').toLowerCase(), rar = HERO_RARITY[card.rarity_color];
    return heroData.filter(function (h) {
      return h.generation === gen && String(h.troopType).toLowerCase() === cls && (!rar || h.rarity === rar);
    });
  }

  function buildSnapshot(screens, confirmations, heroData) {
    confirmations = confirmations || {};
    var heroPick = confirmations.heroes || {};
    var tiles = [], rows = {}, gearRaw = [], cardRaw = [], types = {};
    var unidentified = 0, chests = 0, partialResourceTiles = 0;

    (screens || []).forEach(function (s) {
      types[s.screen_type] = (types[s.screen_type] || 0) + 1;
      (s.entries || []).forEach(function (e) {
        var x = Object.assign({ _img: s.image_index, _screen: s.screen_type }, e);
        if (e.kind === 'grid_item') tiles.push(x);
        else if (e.kind === 'overview_row') rows[ICON_KEY[e.icon] || ('?' + e.label_text)] = x;
        else if (e.kind === 'gear_piece') gearRaw.push(x);
        else if (e.kind === 'hero_card') cardRaw.push(x);
      });
    });

    var dt = dedupe(tiles, function (t) { return t._screen + '|' + t.icon + '|' + (t.rarity_color || '') + '|' + squash(t.denomination_text) + '|' + squash(t.count_text); });
    var grid = {}, gridConf = {}, gridEvidence = {};
    function add(key, amount, conf, ev) {
      grid[key] = (grid[key] || 0) + amount;
      gridConf[key] = gridConf[key] ? worse(gridConf[key], conf) : conf;
      (gridEvidence[key] = gridEvidence[key] || []).push(ev);
    }
    dt.items.forEach(function (e) {
      var count = parseNumber(e.count_text);
      if (!count) { unidentified++; return; }
      if (e.icon === 'chest') { chests += count.value; return; }
      if (e.icon === 'hero_shard_general' || e.icon === 'hero_shard_portrait') {
        var r = SHARD_RARITY[e.rarity_color];
        if (!r) { unidentified++; return; }
        add((e.icon === 'hero_shard_general' ? 'shard' : 'portrait') + r, count.value, e.confidence, e.count_text);
        return;
      }
      var key = ICON_KEY[e.icon];
      if (!key) { unidentified++; return; }
      if (key.indexOf('sp') === 0) {
        var mins = parseDuration(e.denomination_text);
        if (mins === null) { unidentified++; return; }
        add(key, mins * count.value, e.confidence, e.denomination_text + ' x ' + e.count_text);
        return;
      }
      if (/^(bread|wood|stone|iron|gold)$/.test(key)) { partialResourceTiles++; return; }
      var d = parseDenomination(e.denomination_text);
      if (d === null) { unidentified++; return; }
      add(key, d * count.value, e.confidence, (e.denomination_text ? e.denomination_text + ' x ' : '') + e.count_text);
    });

    var values = {}, conflicts = [];
    SPEEDUP_KEYS.forEach(function (k) {
      var g = grid[k], o = rows[k], om = o ? parseDuration(o.count_text) : null;
      if (g != null) {
        values[k] = { value: g, unit: 'min', source: 'Backpack Speedups tab', conf: gridConf[k], evidence: gridEvidence[k] };
        if (om != null && Math.abs(om - g) > Math.max(5, g * 0.01)) conflicts.push({ key: k, a: g, b: om });
      } else if (om != null) {
        values[k] = { value: om, unit: 'min', source: 'Overview: Speedups', conf: o.confidence, evidence: [o.count_text] };
      }
    });
    Object.keys(grid).forEach(function (k) {
      if (values[k] || /^(heroXp|stamina|petFood)$/.test(k)) return;
      values[k] = { value: grid[k], source: 'Backpack', conf: gridConf[k], evidence: gridEvidence[k] };
    });
    ['heroXp', 'stamina', 'petFood', 'bread', 'wood', 'stone', 'iron', 'gold'].forEach(function (k) {
      var o = rows[k], g = grid[k];
      var items = o ? parseNumber(o.items_text) : null, stock = o ? parseNumber(o.in_stock_text) : null;
      if (stock || items) {
        var main = stock || items;
        values[k] = { value: main.value, approx: main.approx, source: 'Overview: Resources (' + (stock ? 'In Stock' : 'Items') + ')', conf: o.confidence, evidence: [o.items_text + ' / ' + o.in_stock_text], itemsValue: items ? items.value : null };
      } else if (g != null) {
        values[k] = { value: g, source: 'Backpack (items only)', conf: gridConf[k], evidence: gridEvidence[k], itemsOnly: true };
      }
    });

    /* Governor Gear: one piece per slot (keep the most confident reading) */
    var gear = {};
    gearRaw.forEach(function (g) {
      if (!SLOT_ROW[g.slot]) return;
      if (!gear[g.slot] || CONF_RANK[g.confidence] > CONF_RANK[gear[g.slot].confidence]) gear[g.slot] = g;
    });
    var gearList = Object.keys(gear).map(function (slot) {
      var g = gear[slot], tier = parseInt(String(g.tier_text || '').replace(/\D/g, ''), 10) || 0;
      return { slot: slot, row: SLOT_ROW[slot], color: g.rarity_color, tier: tier, stars: g.stars_full || 0, charms: g.charm_count || 0,
        rank: (COLOR_RANK[g.rarity_color] || 0) * 100 + tier * 10 + (g.stars_full || 0), conf: g.confidence };
    });

    /* Heroes */
    var dc = dedupe(cardRaw, function (c) { return [c.troop_class, c.rarity_color, squash(c.season_badge), squash(c.level_text), c.stars_full, c.stars_partial, c.locked, squash(c.shard_progress_text)].join('|'); });
    var sigCount = {};
    var heroes = dc.items.map(function (c) {
      var sig = [c.troop_class, c.rarity_color, squash(c.season_badge), squash(c.level_text), c.stars_full, c.stars_partial, c.locked].join('|');
      sigCount[sig] = (sigCount[sig] || 0) + 1;
      var id = sig + '#' + sigCount[sig];
      var cands = heroCandidates(c, heroData), name = null, ambiguous = false;
      if (heroPick[id]) name = heroPick[id];
      else if (cands.length === 1) name = cands[0].name;
      else if (cands.length > 1) ambiguous = true;
      var lv = parseInt(String(c.level_text || '').replace(/\D/g, ''), 10) || null;
      return { id: id, cls: c.troop_class, color: c.rarity_color, gen: parseInt(String(c.season_badge || '').replace(/\D/g, ''), 10) || null,
        level: lv, stars: starsOf(c), locked: !!c.locked, progress: c.shard_progress_text || '', name: name, ambiguous: ambiguous,
        candidates: cands.map(function (h) { return h.name; }) };
    });

    var review = [];
    Object.keys(values).forEach(function (k) {
      var v = values[k], cf = confirmations[k];
      if (cf && cf.rejected) { delete values[k]; return; }
      if (cf && typeof cf.value === 'number') { v.value = cf.value; v.confirmed = true; v.conf = 'high'; return; }
      if (ALWAYS_CONFIRM[k] || v.conf !== 'high') review.push({ key: k, name: NAMES[k] || k, value: v.value, unit: v.unit || '', reason: ALWAYS_CONFIRM[k] ? 'identity' : 'readability' });
    });
    heroes.forEach(function (h) {
      if (h.ambiguous) review.push({ key: 'hero:' + h.id, hero: true, name: 'Season ' + h.gen + ' ' + h.cls + ' hero (' + h.stars + ' stars)', options: h.candidates });
    });

    return { at: Date.now(), types: types, values: values, gear: gearList, heroes: heroes, conflicts: conflicts, review: review,
      unidentified: unidentified, chests: chests, duplicates: dt.duplicates + dc.duplicates, partialResourceTiles: partialResourceTiles };
  }

  function sumKeys(values, keys) {
    var t = 0, any = false;
    keys.forEach(function (k) { if (values[k] && values[k].value != null) { t += values[k].value; any = true; } });
    return any ? t : null;
  }
  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function days(min) {
    var d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = Math.round(min % 60);
    return (d ? d + 'd ' : '') + (h || d ? h + 'h ' : '') + m + 'm';
  }
  function big(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(Math.round(n));
  }

  /* ---------- KvK prep coverage ---------- */
  /* Which inventory keys score in prep, using the guide's own points and days */
  var PREP_ITEMS = [
    { key: 'mithril', pts: 'mithril' }, { key: 'widget', pts: 'widget' }, { key: 'forgehammer', pts: 'forgehammer' },
    { key: 'advTaming', pts: 'advTaming' }, { key: 'commonTaming', pts: 'commonTaming' },
    { key: 'shardMythic', pts: 'mythicShard' }, { key: 'shardEpic', pts: 'epicShard' }, { key: 'shardRare', pts: 'rareShard' },
    { key: 'truegold', pts: 'truegold', confirm: true }, { key: 'truegoldDust', pts: 'tgDust', confirm: true },
    { key: 'spConstruction', pts: 'speedupMin', scores: 'speedConstruction' }, { key: 'spResearch', pts: 'speedupMin', scores: 'speedResearch' },
    { key: 'spTraining', pts: 'speedupMin', scores: 'speedTraining' }, { key: 'spGeneral', pts: 'speedupMin', scores: 'speedGeneral' }
  ];

  function prepCoverage(values, kvk) {
    if (!kvk || !kvk.points || !kvk.chests) return null;
    var pts = {}; kvk.points.forEach(function (p) { pts[p.key] = p; });
    var need = {}, target = {}, used = {};
    kvk.chests.forEach(function (c) { target[c.day] = c.t[c.t.length - 1]; need[c.day] = target[c.day]; used[c.day] = []; });
    var items = [];
    PREP_ITEMS.forEach(function (it) {
      var v = values[it.key], p = pts[it.pts];
      if (!v || !v.value || !p || !p.pts) return;
      if (it.confirm && !v.confirmed) return;
      var d = (it.scores && kvk.scores && kvk.scores[it.scores]) || p.days;
      items.push({ key: it.key, qty: v.value, each: p.pts, days: d.slice(), total: v.value * p.pts });
    });
    /* Least flexible items first, then highest value; each unit fills the neediest day it can score on */
    items.sort(function (a, b) { return a.days.length - b.days.length || b.each - a.each; });
    var surplus = 0;
    items.forEach(function (it) {
      var left = it.qty;
      while (left > 0) {
        var best = null;
        it.days.forEach(function (d) { if (need[d] > 0 && (best === null || need[d] > need[best])) best = d; });
        if (best === null) break;
        var units = Math.min(left, Math.ceil(need[best] / it.each));
        need[best] -= units * it.each; left -= units;
        used[best].push({ key: it.key, pts: units * it.each });
        if (need[best] < 0) need[best] = 0;
      }
      surplus += left * it.each;
    });
    var total = items.reduce(function (s, it) { return s + it.total; }, 0);
    var rows = Object.keys(target).map(Number).sort().map(function (d) {
      return { day: d, target: target[d], short: need[d], covered: Math.min(1, (target[d] - need[d]) / target[d]), from: used[d] };
    });
    return { rows: rows, total: total, surplus: surplus, topAll: rows.reduce(function (s, r) { return s + r.target; }, 0), items: items };
  }

  function bestBuysForDay(day, kvk) {
    return kvk.points.filter(function (p) { return p.pts && p.days.indexOf(day) >= 0; })
      .sort(function (a, b) { return b.pts - a.pts; }).slice(0, 3);
  }

  /* ---------- Hero targets from the Heroes tab ---------- */
  function targetStars(hero, spend) {
    var ri = hero && hero.recommendedInvestment;
    if (!ri) return { stars: null, text: '' };
    var key = spend === 'big' ? 'whale' : spend === 'mid' ? 'midSpender' : 'f2p';
    var t = ri[key] || ri.f2p || '';
    /* starTarget holds the real numbers; null means no star target. Never read stars out of words like "Max". */
    if (hero.starTarget) return { stars: hero.starTarget[key] == null ? null : hero.starTarget[key], text: t };
    if (/^skip/i.test(t)) return { stars: 0, text: t };
    var m = /(\d)\s*-?\s*star/i.exec(t);
    return { stars: m ? Number(m[1]) : null, text: t };
  }

  /* ---------- Recommendations ---------- */
  function evaluate(snapshot, goal, spend, kvk, heroData, roles) {
    var v = snapshot.values, kvkMode = goal === 'kvk';
    var first = [], next = [], skip = [], check = [], confirm = [];
    var byName = {}; (heroData || []).forEach(function (h) { byName[h.name] = h; });

    var cov = prepCoverage(v, kvk);
    var shortDays = cov ? cov.rows.filter(function (r) { return r.short > 0; }) : [];

    /* Gear analysis */
    var gear = snapshot.gear || [], gearCard = null;
    if (gear.length >= 4) {
      var rowsG = {};
      gear.forEach(function (g) { (rowsG[g.row] = rowsG[g.row] || []).push(g); });
      var pairs = Object.keys(rowsG).map(function (r) {
        var a = rowsG[r]; return { row: r, avg: a.reduce(function (s, g) { return s + g.rank; }, 0) / a.length, pieces: a };
      }).sort(function (a, b) { return a.avg - b.avg; });
      var weakest = pairs[0], strongest = pairs[pairs.length - 1];
      var desc = function (g) { return COLOR_WORD[g.color] + (g.tier ? ' T' + g.tier : '') + ' ' + g.stars + '\u2605'; };
      var gearEv = gear.map(function (g) { return g.slot.replace('_', ' ') + ': ' + desc(g); });
      ['satin', 'gildedThreads', 'artisansVision'].forEach(function (k) { if (v[k]) gearEv.push('You hold ' + fmt(v[k].value) + ' ' + NAMES[k]); });
      var uneven = strongest.avg - weakest.avg >= 5;
      gearCard = { key: 'gear', title: 'Governor Gear materials', link: '#gear-charms', evidence: gearEv,
        why: 'Gear is permanent Attack and Defense for every march. Your weakest pair is the ' + weakest.row + ' row (' + weakest.pieces.map(desc).join(', ') + ')' +
          (uneven ? ' - behind your ' + strongest.row + ' row, so it\'s the cheapest place to gain.' : '. Your pieces are fairly even, so upgrade pairs together.') +
          ' Tap that piece in-game to see which material actually blocks the next upgrade - buy that one, not the others.' +
          (kvkMode ? ' Do the upgrade on prep Day 5, when Governor Gear scores. The Mystic Trial store also sells Governor Gear chests.' : ''),
        strong: uneven || gear.every(function (g) { return COLOR_RANK[g.color] <= 3; }) };
    } else {
      check.push({ key: 'gear', title: 'Governor Gear', link: '#gear-charms', evidence: [], why: 'Add your Governor Profile screenshot to see which gear to buy materials for.' });
    }

    /* Hero analysis */
    var heroes = snapshot.heroes || [], heroCard = null, xpCard = null;
    if (heroes.length) {
      var maxGen = heroes.reduce(function (m, h) { return Math.max(m, h.gen || 0); }, 0);
      /* Four separate cases - never mix them:
       *   gaps      confirmed star target, and general shards of that rarity work
       *   ownOnly   confirmed target, but only the Hero's own shards work (generalShards: false)
       *   unknown   no confirmed target -> ask the player to confirm, never tell them to spend
       *   locked    not owned -> general shards can't unlock it
       *   future    not in Kingdom 1625 yet -> planning only
       *   hold      doesn't fit the roles picked on the Your Role tab */
      var gaps = [], ownOnly = [], unknown = [], locked = [], future = [], hold = [];
      var isFuture = function (h) { return (heroData || []).some(function (d) { return d.generation === h.gen && d.availableNow === false; }); };
      maxGen = heroes.reduce(function (m, h) { return isFuture(h) ? m : Math.max(m, h.gen || 0); }, 0);
      /* Only rally joiners or defensive support picked: shards matter for one joiner Hero, up to 4 stars */
      var joinKinds = (roles || []).map(function (r) { return { joiner: 'offense', support: 'defense', farm: 'none' }[r]; });
      var joinOnly = joinKinds.length > 0 && joinKinds.every(Boolean);
      var hasJoiner = function (kind) { return heroes.some(function (h) { var d = h.name && byName[h.name]; return d && !h.locked && !isFuture(h) && d.joiner === kind && h.stars >= 4; }); };
      var fitsRole = function (d) { return joinKinds.indexOf(d.joiner) !== -1 && !hasJoiner(d.joiner); };
      heroes.forEach(function (h) {
        if (isFuture(h)) { if (h.name) future.push(h); return; }
        if (h.locked) { if (h.gen && h.gen === maxGen) locked.push(h); return; }
        var d = h.name && byName[h.name];
        if (!d) return;
        var t = targetStars(d, spend);
        if (t.stars === null) { if (d.rarity === 'Legendary' && h.stars < 5) unknown.push({ h: h, text: t.text }); return; }
        if (joinOnly && t.stars > 0 && h.stars < t.stars) {
          if (!fitsRole(d)) { hold.push(h); return; }
          t = { stars: Math.min(4, t.stars), text: t.text };
        }
        if (t.stars > 0 && h.stars < t.stars) (d.generalShards === false ? ownOnly : gaps).push({ h: h, target: t.stars, gap: t.stars - h.stars, rarity: d.rarity });
      });
      /* Finish the Hero closest to target first. A newer generation only breaks ties. */
      gaps.sort(function (x, y) { return x.gap - y.gap || (y.h.gen || 0) - (x.h.gen || 0); });
      var heroNames = function (l) { return l.map(function (g) { return g.h.name; }).join(', '); };
      var targetLine = function (g) { return g.h.name + ': ' + g.h.stars + '\u2605 - Heroes tab target ' + g.target + '\u2605 for your spending'; };
      if (gaps.length) {
        var top = gaps.slice(0, 3), ev = top.map(targetLine);
        var mythic = top.filter(function (g) { return g.rarity === 'Legendary'; }), epic = top.filter(function (g) { return g.rarity === 'Epic'; });
        var held = function (key, word, list) {
          var n = sumKeys(v, [key]);
          if (!n || !list.length) return '';
          ev.push('You hold ' + fmt(n) + ' general ' + word + ' shards');
          return 'Your ' + fmt(n) + ' general ' + word + ' shards work on ' + heroNames(list) + ' - use those before buying more. ';
        };
        var onWheel = top.filter(function (g) { return /roulette/i.test(byName[g.h.name].acquisitionMethod); });
        var wheel = onWheel.length ? heroNames(onWheel) + (onWheel.length > 1 ? ' are Roulette Heroes' : ' is a Roulette Hero') + ', so check the wheel before using general shards. ' : '';
        var use = held('shardMythic', 'Mythic', mythic) + held('shardEpic', 'Epic', epic);
        heroCard = { key: 'heroes', title: 'Hero shards for ' + heroNames(top), link: '#heroes', evidence: ev,
          why: 'These Heroes are below the star level the Heroes tab recommends for your spending. ' + (top.length > 1 ? 'Finish the first one before you start the next. ' : '') + use + wheel +
            (kvkMode ? 'Ascend on prep Days 2-3, when shards score (Mythic 3,040, Epic 1,220 each).' : 'Only buy shards for the Heroes you actually march with.'),
          strong: mythic.some(function (g) { return g.gap >= 1.5; }) };
      }
      if (ownOnly.length) confirm.push({ key: 'ownShards', title: heroNames(ownOnly) + ': own shards only', link: '#heroes', evidence: ownOnly.map(targetLine),
        why: 'General Mythic shards can\'t be used on ' + heroNames(ownOnly) + '. Only that Hero\'s own shards work, and those mostly come from paid packs. Keep your general shards for other Heroes.' });
      if (unknown.length) confirm.push({ key: 'unknownTarget', title: 'Confirm before you spend: ' + heroNames(unknown), link: '#heroes',
        evidence: unknown.map(function (g) { return g.h.name + ': ' + g.h.stars + '\u2605' + (g.text ? ' - ' + g.text : ''); }),
        why: 'The Heroes tab has no confirmed star target for ' + (unknown.length > 1 ? 'these Heroes' : 'this Hero') + ' at your spending, so don\'t spend shards yet. Check the role your alliance needs from you and the Hero\'s skills in-game first.' });
      var listed = function (l) { return l.map(function (h) { return h.name; }).join(', '); };
      if (hold.length) skip.push({ key: 'heroHold', title: 'Shards for ' + listed(hold), link: '#your-role', evidence: [],
        why: 'You picked only joining or support on the Your Role tab. One joiner Hero at 4 stars is enough for that, so keep these shards. Planning to lead? Add that role on the Your Role tab.' });
      if (future.length) confirm.push({ key: 'futureHeroes', title: 'Not in Kingdom 1625 yet: ' + listed(future), link: '#hero-roadmap',
        evidence: future.map(function (h) { return h.name + ': Gen ' + h.gen + ', due ' + byName[h.name].releaseTiming; }),
        why: 'Don\'t spend on these yet. Use the Hero Roadmap to plan. If you already own one, you may be in an older kingdom, so check the dates there.' });
      if (locked.length) confirm.push({ key: 'lockedHeroes', title: 'Newest Heroes you haven\'t unlocked', link: '#heroes',
        evidence: locked.map(function (h) {
          var c = heroCandidates({ season_badge: 'S' + h.gen, troop_class: h.cls, rarity_color: h.color }, heroData);
          return (c.length === 1 ? c[0].name : 'Season ' + h.gen + ' ' + h.cls) + (h.progress ? ' (' + h.progress + ')' : '');
        }),
        why: 'General shards can\'t unlock a Hero - only that Hero\'s own shards can. Check the Heroes tab for where they come from, and only chase one that fits your role.' });
      var joiners = heroes.filter(function (h) { return !h.locked && h.name && byName[h.name] && byName[h.name].joiner === 'offense'; });
      if (joiners.length) confirm.push({ key: 'joiner', title: 'Your rally joiner Hero', link: '#heroes',
        evidence: joiners.map(function (h) { return h.name + ': ' + byName[h.name].firstSkill.name + ' - ' + byName[h.name].firstSkill.effect; }),
        why: 'If you join rallies, get one of these first Expedition skills to Lv. 5. 4 stars is usually enough for that. Skill levels aren\'t on the Heroes screenshot, so check in-game. Widgets add nothing when you join.' });
      var unlocked = heroes.filter(function (h) { return !h.locked && h.level; });
      var at80 = unlocked.filter(function (h) { return h.level >= 80; }).length;
      if (unlocked.length) {
        var share = at80 / unlocked.length;
        xpCard = { key: 'heroXp', title: 'Hero XP', link: '#heroes',
          evidence: [at80 + ' of ' + unlocked.length + ' scanned heroes are Lv. 80'].concat(v.heroXp ? ['You hold ' + big(v.heroXp.value) + ' Hero XP'] : []),
          why: share >= 0.7 ? 'Most of your scanned heroes are already Lv. 80, so XP is not what\'s holding you back.' : 'Several scanned heroes are below Lv. 80 - level the ones you march with before buying anything else for them.',
          skip: share >= 0.7 };
      }
    } else {
      check.push({ key: 'heroes', title: 'Hero shards', link: '#heroes', evidence: [], why: 'Add your Heroes screenshots (sorted by Power) to see whose shards are worth buying.' });
    }

    /* KvK prep */
    if (kvkMode) {
      if (!cov || !cov.items.length) {
        check.push({ key: 'prep', title: 'KvK prep items', link: '#kvk', evidence: [], why: 'Add your Backpack Speedups, Resources and Other screenshots to see which prep days you\'re short on.' });
      } else if (shortDays.length) {
        shortDays.sort(function (a, b) { return b.short - a.short; }).forEach(function (r, i) {
          var buys = bestBuysForDay(r.day, kvk);
          (i < 2 ? first : next).push({ key: 'prep' + r.day, title: 'Day ' + r.day + ' prep items', link: '#kvk',
            evidence: buys.map(function (b) { return b.label + ': ' + fmt(b.pts) + ' pts each - about ' + fmt(Math.ceil(r.short / b.pts)) + ' would close the gap'; }),
            why: 'Your backpack reaches about ' + Math.round(r.covered * 100) + '% of Day ' + r.day + '\'s top personal chest (' + big(r.target) + '), short by about ' + big(r.short) + '. ' +
              'Highest points per item that day: ' + buys.map(function (b) { return b.label + ' (' + fmt(b.pts) + ')'; }).join(', ') + '.' +
              (snapshot.chests ? ' Check your ' + fmt(snapshot.chests) + ' unopened chests first - a choice chest may already cover it.' : '') });
        });
      }
      if (cov && cov.items.length && !shortDays.length) {
        skip.push({ key: 'prep', title: 'Extra prep items', link: '#kvk',
          evidence: cov.rows.map(function (r) { return 'Day ' + r.day + ': top chest ' + big(r.target) + ' - covered'; }),
          why: 'Your backpack already reaches every day\'s top personal chest - about ' + (cov.total / cov.topAll).toFixed(1) + 'x the ' + big(cov.topAll) + ' needed across all five days. Only buy prep items if you\'re chasing ranking; Mithril (40,000) and Tempered Truegold (30,000) score the most per item.' });
      }
      /* With prep covered, battle strength is what to buy */
      if (heroCard) (heroCard.strong && !shortDays.length ? first : next).push(heroCard);
      if (gearCard) (gearCard.strong && !shortDays.length ? first : next).push(gearCard);
      if (!v.spHealing && v.spGeneral) next.push({ key: 'healing', title: 'Healing speedups', link: '#kvk', evidence: [], why: 'No healing speedups were read. The KvK tab keeps them for battle day - worth having some before KvK.' });
    } else {
      if (heroCard) (heroCard.strong ? first : next).push(heroCard);
      if (gearCard) (gearCard.strong ? first : next).push(gearCard);
      if (v.truegold && v.truegold.confirmed) next.push({ key: 'truegold', title: 'Truegold', link: '#truegold',
        evidence: ['Truegold: ' + fmt(v.truegold.value)].concat(v.truegoldDust && v.truegoldDust.confirmed ? ['Truegold Dust: ' + fmt(v.truegoldDust.value)] : []),
        why: 'Compare your Truegold with your next building\'s cost on the True Gold tab. If it falls short, this is often the real progression wall. Do the upgrade on a KvK prep day so it also scores.' });
      check.push({ key: 'charms', title: 'Governor Charms', link: '#gear-charms', evidence: [],
        why: 'Charms add Health and Lethality (gear adds Attack and Defense). Their levels aren\'t shown on the profile screen - tap a gear piece to compare charms with your gear before buying charm materials.' });
    }

    /* Speedups */
    var prepMin = sumKeys(v, ['spGeneral', 'spConstruction', 'spResearch', 'spTraining']);
    if (prepMin !== null) {
      skip.push({ key: 'speedups', title: 'Speedups', link: '#kvk',
        evidence: ['spGeneral', 'spConstruction', 'spResearch', 'spTraining', 'spHealing'].filter(function (k) { return v[k]; }).map(function (k) { return NAMES[k] + ': ' + days(v[k].value); }),
        why: 'You hold ' + days(prepMin) + ' of building, research and training speedups' + (kvkMode && cov ? ' - they score prep Days 1, 2 and 5 (training also Day 4)' : '') + '. Time isn\'t your bottleneck - don\'t buy more.' });
    }
    if (xpCard) (xpCard.skip ? skip : next).push(xpCard);
    else if (v.heroXp) skip.push({ key: 'heroXp', title: 'Hero XP', link: '#heroes', evidence: ['You hold ' + big(v.heroXp.value)], why: 'You have a solid XP reserve. Add your Heroes screenshots to check who still needs levels.' });
    var res = ['bread', 'wood', 'stone', 'iron', 'gold'].filter(function (k) { return v[k] && v[k].value != null; });
    if (res.length) skip.push({ key: 'resources', title: 'Resources', link: '#city',
      evidence: res.map(function (k) { return NAMES[k] + ': ' + big(v[k].value); }).concat(snapshot.chests ? ['Plus ' + fmt(snapshot.chests) + ' unopened chests'] : []),
      why: 'Nothing scanned shows a shortage. Buy resource packs only if an upgrade screen shows you\'re short.' });
    if (v.stamina) skip.push({ key: 'stamina', title: 'Stamina', link: '#backpack', evidence: [fmt(v.stamina.value) + ' ' + (v.stamina.itemsOnly ? 'in items' : 'in stock')], why: 'A solid reserve for hunts and events.' });

    var gemsNote = v.gems ? 'You hold ' + fmt(v.gems.value) + ' packaged gems - use them on your Buy first items before spending money.' : '';
    return { goal: goal, spend: spend, rulesVersion: RULES_VERSION, first: first, next: next, skip: skip, check: check, confirm: confirm, coverage: kvkMode ? cov : null, gemsNote: gemsNote };
  }

  var core = { parseNumber: parseNumber, parseDuration: parseDuration, parseDenomination: parseDenomination, buildSnapshot: buildSnapshot,
    evaluate: evaluate, prepCoverage: prepCoverage, targetStars: targetStars, sumKeys: sumKeys, NAMES: NAMES };
  if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }
  root.GovernorAdvisorCore = core;

  /* ================= UI ================= */

  var STORE_KEY = 'ga-snapshot-v2';
  var MAX_IMAGES = 12, MAX_SIDE = 2000;
  var app = document.getElementById('gaApp');
  if (!app) return;

  var state = { files: [], screens: null, confirmations: {}, snapshot: null, goal: null, spend: null, busy: false, remaining: null, saved: null, adding: false };

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function workerUrl() { try { return WORKER_URL; } catch (e) { return 'https://bbq-kingshot.burseer.workers.dev'; } }
  /* Roles saved by the Your Role tab. Nothing saved = no role filter. */
  function pickedRoles() { try { var r = JSON.parse(localStorage.getItem('yr-roles') || 'null'); return Array.isArray(r) ? r : []; } catch (e) { return []; } }
  function heroData() { try { return HERO_DATA; } catch (e) { return []; } }
  function kvkData() { try { return KVK_PREP; } catch (e) { return null; } }
  function deviceToken() {
    try {
      var t = JSON.parse(localStorage.getItem('mt-token') || 'null');
      if (t && /^[a-f0-9]{32}$/.test(t)) return t;
      var a = new Uint8Array(16); crypto.getRandomValues(a);
      t = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      localStorage.setItem('mt-token', JSON.stringify(t));
      return t;
    } catch (e) { return null; }
  }
  function loadSaved() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; } }
  function save(obj) { try { localStorage.setItem(STORE_KEY, JSON.stringify(obj)); return true; } catch (e) { return false; } }
  function clearSaved() { try { localStorage.removeItem(STORE_KEY); localStorage.removeItem('ga-snapshot-v1'); } catch (e) {} }
  function ageText(at) { var d = Math.floor((Date.now() - at) / 86400000); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; }
  function rebuild() { state.snapshot = buildSnapshot(state.screens, state.confirmations, heroData()); }

  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, MAX_SIDE / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.86));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error(file.name + ' could not be opened as an image.')); };
      img.src = url;
    });
  }

  function render() {
    var h = '';
    if (state.saved && !state.snapshot) {
      var s = state.saved;
      h += '<div class="ga-card ga-saved"><strong>Saved scan from ' + esc(new Date(s.at).toLocaleDateString()) + '</strong> (' + ageText(s.at) + ')' +
        (Date.now() - s.at > 7 * 86400000 ? '<div class="ga-stale">Over a week old - inventories change fast. Consider a fresh scan.</div>' : '') +
        '<div class="ga-actions"><button type="button" class="ga-btn" data-act="open-saved">View results</button>' +
        '<button type="button" class="ga-btn ga-btn-ghost" data-act="delete-saved">Delete saved scan</button></div></div>';
    }
    if (!state.snapshot || state.adding) h += renderChecklist() + renderUpload();
    if (state.snapshot && !state.adding) {
      if (state.snapshot.review.length) h += renderReview();
      h += renderChoices();
      if (state.goal && state.spend && !state.snapshot.review.length) h += renderResults();
    }
    app.innerHTML = h;
    bind();
  }

  function renderChecklist() {
    if (state.adding) return '<div class="ga-card"><div class="ga-step">Add screenshots to this scan</div><p class="ga-p">Add only what was missing - it merges into your current results. This counts as one scan.</p></div>';
    return '<div class="ga-card"><div class="ga-step">Step 1 - Take your screenshots</div>' +
      '<p class="ga-p">Governor Profile, Heroes (sorted by Power, 2 shots), Backpack Speedups, Backpack Resources (top) and Backpack Other (top to bottom, 3-4 shots). ' +
      '<a href="#ga-screenshots">See the full list and where to tap</a>.</p></div>';
  }

  function renderUpload() {
    var thumbs = state.files.map(function (f, i) {
      return '<div class="ga-thumb"><img src="' + f.preview + '" alt="Screenshot ' + (i + 1) + '"><button type="button" class="ga-x" data-act="remove" data-i="' + i + '" aria-label="Remove screenshot ' + (i + 1) + '">&times;</button></div>';
    }).join('');
    return '<div class="ga-card"><div class="ga-step">' + (state.adding ? 'Upload' : 'Step 2 - Upload') + '</div>' +
      '<label class="ga-btn ga-file">Choose screenshots<input type="file" id="gaFiles" accept="image/png,image/jpeg,image/webp" multiple></label>' +
      '<span class="ga-count">' + state.files.length + ' of ' + MAX_IMAGES + '</span>' +
      (thumbs ? '<div class="ga-thumbs">' + thumbs + '</div>' : '') +
      '<label class="ga-consent"><input type="checkbox" id="gaConsent"' + (state.consent ? ' checked' : '') + '> Send these screenshots to the AI reader (OpenAI, through our server) to read the numbers. They are not stored.</label>' +
      '<button type="button" class="ga-btn ga-go" data-act="scan"' + (state.files.length && state.consent && !state.busy ? '' : ' disabled') + '>' + (state.busy ? 'Reading your screenshots - this takes up to a minute...' : 'Read my screenshots') + '</button>' +
      (state.adding ? '<button type="button" class="ga-btn ga-btn-ghost ga-go" data-act="cancel-add">Back to results</button>' : '') +
      (state.error ? '<div class="sg-calc-out warn ga-msg">' + esc(state.error) + '</div>' : '') +
      '<p class="ga-note">' + (state.remaining != null ? state.remaining + ' scan' + (state.remaining === 1 ? '' : 's') + ' left today on this device.' : '10 scans a day per device. Resets at 00:00 UTC.') + '</p></div>';
  }

  function renderReview() {
    var rows = state.snapshot.review.map(function (r) {
      if (r.hero) {
        return '<div class="ga-review-row"><div><strong>' + esc(r.name) + '</strong><div class="ga-note">More than one Hero fits this card - which one is it?</div></div>' +
          '<div class="ga-actions">' + r.options.map(function (o) { return '<button type="button" class="ga-btn ga-btn-ghost" data-act="hero" data-key="' + esc(r.key) + '" data-name="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') + '</div></div>';
      }
      return '<div class="ga-review-row"><div><strong>' + esc(r.name) + '</strong>' +
        '<div class="ga-note">' + (r.reason === 'identity' ? 'Read from the icon - is this the right item and amount?' : 'This reading was hard to see - is it right?') + '</div></div>' +
        '<label class="ga-inline">' + (r.unit === 'min' ? 'Minutes' : 'Amount') + ' <input type="number" min="0" inputmode="numeric" data-review="' + esc(r.key) + '" value="' + esc(r.value) + '"></label>' +
        '<div class="ga-actions"><button type="button" class="ga-btn" data-act="confirm" data-key="' + esc(r.key) + '">Looks right</button>' +
        '<button type="button" class="ga-btn ga-btn-ghost" data-act="reject" data-key="' + esc(r.key) + '">Not this item</button></div></div>';
    }).join('');
    return '<div class="ga-card"><div class="ga-step">Step 3 - Check ' + state.snapshot.review.length + ' reading' + (state.snapshot.review.length === 1 ? '' : 's') + '</div>' + rows + '</div>';
  }

  function renderChoices() {
    function opt(group, id, label, sub) {
      var on = state[group] === id;
      return '<button type="button" class="ga-goal' + (on ? ' on' : '') + '" data-act="' + group + '" data-v="' + id + '" aria-pressed="' + on + '"><strong>' + label + '</strong>' + (sub ? '<span>' + sub + '</span>' : '') + '</button>';
    }
    return '<div class="ga-card"><div class="ga-step">What are you buying for?</div>' +
      '<div class="ga-goals">' + opt('goal', 'kvk', 'KvK prep', 'Reach the prep chests, then battle strength') + opt('goal', 'progression', 'Natural progression', 'Gear, heroes and buildings') + '</div>' +
      '<div class="ga-step" style="margin-top:14px;">How do you usually spend?</div>' +
      '<div class="ga-goals ga-goals-3">' + opt('spend', 'f2p', 'Free-to-play', '') + opt('spend', 'mid', 'Mid spender', '') + opt('spend', 'big', 'Big spender', '') + '</div>' +
      (state.goal && state.spend ? '' : '<p class="ga-note">Pick both to see your buy list. The spending level sets the hero star targets from the Heroes tab. You can switch anytime.</p>') + '</div>';
  }

  function card(c) {
    return '<div class="ga-result ga-band-' + c._band + '"><div class="ga-result-head"><strong>' + esc(c.title) + '</strong></div>' +
      '<p class="ga-p">' + esc(c.why) + '</p>' +
      (c.evidence && c.evidence.length ? '<details class="ga-ev"><summary>What this is based on</summary><ul>' + c.evidence.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>' : '') +
      (c.link ? '<p class="ga-next"><a href="' + c.link + '">Open guide section</a></p>' : '') + '</div>';
  }
  function group(label, sub, list, band) {
    if (!list.length) return '';
    return '<div class="ga-group"><div class="ga-group-head ga-band-' + band + '"><span class="ga-badge">' + label + '</span>' + (sub ? '<span class="ga-sub">' + sub + '</span>' : '') + '</div>' +
      list.map(function (c) { c._band = band; return card(c); }).join('') + '</div>';
  }

  function renderResults() {
    var r = evaluate(state.snapshot, state.goal, state.spend, kvkData(), heroData(), pickedRoles());
    var snap = state.snapshot;
    var lead = r.first.length ? 'Buy first: ' + r.first.map(function (c) { return c.title; }).join('; ') + '.' : 'Nothing scanned needs buying first.';
    var h = '<div class="ga-card ga-summary"><div class="ga-step">Your buy list - ' + (state.goal === 'kvk' ? 'KvK prep' : 'Natural progression') + '</div><p class="ga-p">' + esc(lead) +
      (r.skip.length ? ' Skip buying: ' + esc(r.skip.map(function (c) { return c.title.toLowerCase(); }).join(', ')) + '.' : '') + '</p>' +
      (r.gemsNote ? '<p class="ga-note">' + esc(r.gemsNote) + '</p>' : '') + '</div>';

    if (r.coverage && r.coverage.items.length) {
      h += '<div class="ga-card"><div class="ga-step">Prep days - what your backpack already covers</div><div class="tg-table-wrap"><table class="tg-table"><thead><tr><th>Day</th><th>Top chest</th><th>Covered</th><th>Short by</th></tr></thead><tbody>' +
        r.coverage.rows.map(function (x) { return '<tr' + (x.short ? ' class="tg-highlight"' : '') + '><td>Day ' + x.day + '</td><td>' + big(x.target) + '</td><td>' + Math.round(x.covered * 100) + '%</td><td>' + (x.short ? big(x.short) : '-') + '</td></tr>'; }).join('') +
        '</tbody></table></div><p class="ga-note">Uses the KvK tab\'s points per item and top personal chest targets. Counts Mithril, Widgets, Forgehammers, Taming Marks, general Hero Shards, confirmed Truegold and Dust, and speedups. Hero-specific shards and unopened chests are not counted.</p></div>';
    }
    h += group('Buy first', 'Your biggest gaps', r.first, 'prioritize');
    h += group('Buy next', 'Once the first ones are covered', r.next, 'evaluate');
    h += group('Confirm first', 'Check these in-game before you spend', r.confirm, 'info');
    h += group('Skip buying', 'You already have plenty', r.skip, 'defer');
    h += group('Add a screenshot', 'To complete the picture', r.check, 'info');

    var labels = { backpack_resources_grid: 'Backpack Resources', backpack_speedups_grid: 'Backpack Speedups', backpack_other_grid: 'Backpack Other', backpack_gear_grid: 'Backpack Gear', backpack_bonuses_grid: 'Backpack Bonuses', overview_resources: 'Overview: Resources', overview_speedups: 'Overview: Speedups', governor_profile: 'Governor Profile', heroes_roster: 'Heroes', not_kingshot_or_unknown: 'Not recognized' };
    var cov = Object.keys(snap.types).map(function (t) { return esc(labels[t] || t) + (snap.types[t] > 1 ? ' x' + snap.types[t] : ''); });
    var vals = Object.keys(snap.values).map(function (k) {
      var x = snap.values[k];
      return '<tr><td>' + esc(NAMES[k] || k) + '</td><td>' + (x.value == null ? 'blank' : (x.unit === 'min' ? days(x.value) : fmt(x.value)) + (x.approx ? ' (approx.)' : '')) + '</td><td>' + esc(x.source) + (x.confirmed ? ' - confirmed' : '') + '</td></tr>';
    }).join('');
    var heroesRows = (snap.heroes || []).map(function (x) {
      return '<tr><td>' + esc(x.name || (x.gen ? 'Season ' + x.gen + ' ' : '') + x.cls) + '</td><td>' + (x.locked ? 'Locked ' + esc(x.progress) : 'Lv. ' + (x.level || '?') + ', ' + x.stars + '\u2605') + '</td></tr>';
    }).join('');
    h += '<details class="ga-card ga-details"><summary>Scan details</summary>' +
      '<p class="ga-note"><strong>Screens read:</strong> ' + (cov.join(', ') || 'none') + '</p>' +
      (snap.duplicates ? '<p class="ga-note">' + snap.duplicates + ' repeated item' + (snap.duplicates === 1 ? '' : 's') + ' from overlapping screenshots counted once.</p>' : '') +
      (snap.unidentified ? '<p class="ga-note">' + snap.unidentified + ' item' + (snap.unidentified === 1 ? '' : 's') + ' couldn\'t be identified and were left out.</p>' : '') +
      (snap.chests ? '<p class="ga-note">' + fmt(snap.chests) + ' unopened chests seen (contents unknown, not counted).</p>' : '') +
      (state.failed && state.failed.length ? '<p class="ga-note">' + state.failed.length + ' screenshot(s) couldn\'t be read this time - use "Add screenshots" to retry them.</p>' : '') +
      '<div class="tg-table-wrap"><table class="tg-table"><thead><tr><th>Item</th><th>Amount</th><th>From</th></tr></thead><tbody>' + vals + '</tbody></table></div>' +
      (heroesRows ? '<div class="tg-table-wrap"><table class="tg-table"><thead><tr><th>Hero</th><th>Level / stars</th></tr></thead><tbody>' + heroesRows + '</tbody></table></div>' : '') +
      '<p class="ga-note">Rules version ' + RULES_VERSION + '. Advice uses the guide\'s KvK and Heroes data plus what you scanned - not game data we can\'t see.</p></details>';

    h += '<div class="ga-card"><div class="ga-actions">' +
      '<button type="button" class="ga-btn" data-act="add">Add screenshots</button>' +
      '<button type="button" class="ga-btn ga-btn-ghost" data-act="save">Save on this device</button>' +
      '<button type="button" class="ga-btn ga-btn-ghost" data-act="export">Export</button>' +
      '<label class="ga-btn ga-btn-ghost ga-file">Import<input type="file" id="gaImport" accept="application/json,.json"></label>' +
      '<button type="button" class="ga-btn ga-btn-ghost" data-act="restart">New scan</button>' +
      '</div>' + (state.flash ? '<p class="ga-note">' + esc(state.flash) + '</p>' : '') +
      '<p class="ga-note">Saving keeps only what was read from your screenshots, in this browser. No images, names or IDs.</p></div>';
    return h;
  }

  function bind() {
    var f = document.getElementById('gaFiles');
    if (f) f.addEventListener('change', function () { addFiles(f.files); });
    var c = document.getElementById('gaConsent');
    if (c) c.addEventListener('change', function () { state.consent = c.checked; render(); });
    var imp = document.getElementById('gaImport');
    if (imp) imp.addEventListener('change', function () { importFile(imp.files && imp.files[0]); });
  }

  app.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-act]');
    if (!b || !app.contains(b)) return;
    var act = b.getAttribute('data-act');
    state.flash = '';
    if (act === 'remove') { state.files.splice(Number(b.getAttribute('data-i')), 1); render(); }
    else if (act === 'scan') scan();
    else if (act === 'goal' || act === 'spend') { state[act] = b.getAttribute('data-v'); render(); }
    else if (act === 'confirm' || act === 'reject') {
      var key = b.getAttribute('data-key');
      if (act === 'reject') state.confirmations[key] = { rejected: true };
      else {
        var inp = app.querySelector('[data-review="' + key + '"]');
        var n = inp ? Math.max(0, Math.round(Number(inp.value))) : NaN;
        if (!isFinite(n)) return;
        state.confirmations[key] = { value: n };
      }
      rebuild(); render();
    }
    else if (act === 'hero') {
      state.confirmations.heroes = state.confirmations.heroes || {};
      state.confirmations.heroes[b.getAttribute('data-key').slice(5)] = b.getAttribute('data-name');
      rebuild(); render();
    }
    else if (act === 'add') { state.adding = true; state.files = []; state.error = ''; render(); app.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (act === 'cancel-add') { state.adding = false; state.files = []; render(); }
    else if (act === 'save') {
      var ok = save({ v: 2, at: state.snapshot.at, screens: state.screens, confirmations: state.confirmations, goal: state.goal, spend: state.spend });
      state.saved = ok ? loadSaved() : state.saved;
      state.flash = ok ? 'Saved on this device.' : 'Could not save - your browser may block storage.';
      render();
    }
    else if (act === 'export') exportSnapshot();
    else if (act === 'restart') { state.snapshot = null; state.screens = null; state.confirmations = {}; state.files = []; state.error = ''; state.adding = false; render(); }
    else if (act === 'open-saved') openSaved(state.saved);
    else if (act === 'delete-saved') { clearSaved(); state.saved = null; render(); }
  });

  function addFiles(list) {
    state.error = '';
    var arr = Array.prototype.slice.call(list || []);
    var room = MAX_IMAGES - state.files.length;
    if (arr.length > room) state.error = 'Up to ' + MAX_IMAGES + ' screenshots per scan - only the first ' + room + ' were added.';
    arr.slice(0, Math.max(0, room)).forEach(function (file) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { state.error = file.name + ' isn\'t a PNG, JPEG or WebP image.'; return; }
      state.files.push({ file: file, preview: URL.createObjectURL(file) });
    });
    render();
  }

  function scan() {
    if (state.busy || !state.files.length) return;
    state.busy = true; state.error = ''; render();
    Promise.all(state.files.map(function (f) { return shrink(f.file); }))
      .then(function (images) {
        var headers = { 'Content-Type': 'application/json' }, tok = deviceToken();
        if (tok) headers['X-MT-Token'] = tok;
        return fetch(workerUrl() + '/advisor/extract', { method: 'POST', headers: headers, body: JSON.stringify({ images: images }) });
      })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        state.busy = false;
        if (!x.ok) { state.error = x.d.error || 'Something went wrong reading the screenshots.'; render(); return; }
        state.remaining = x.d.remaining;
        state.failed = x.d.failedImages || [];
        var incoming = x.d.screens || [];
        if (state.adding && state.screens) {
          var offset = state.screens.reduce(function (m, s) { return Math.max(m, s.image_index); }, -1) + 1;
          incoming = incoming.map(function (s) { return Object.assign({}, s, { image_index: s.image_index + offset }); });
          state.screens = state.screens.concat(incoming);
        } else {
          state.screens = incoming; state.confirmations = {};
        }
        rebuild();
        var snap = state.snapshot;
        if (!Object.keys(snap.values).length && !snap.gear.length && !snap.heroes.length) {
          state.snapshot = state.adding ? state.snapshot : null;
          state.error = 'We couldn\'t find any Kingshot numbers in those screenshots. Check the list in Step 1 and try again.';
        } else {
          state.files = []; state.adding = false;
        }
        render();
        app.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function (e) { state.busy = false; state.error = (e && e.message) || 'Network problem - try again.'; render(); });
  }

  function openSaved(s) {
    if (!s || !s.screens) return;
    state.screens = s.screens; state.confirmations = s.confirmations || {}; state.goal = s.goal || null; state.spend = s.spend || null;
    rebuild(); state.snapshot.at = s.at; state.adding = false;
    render();
  }
  function exportSnapshot() {
    var data = JSON.stringify({ v: 2, app: 'kingdom1625-governor-advisor', at: state.snapshot.at, screens: state.screens, confirmations: state.confirmations, goal: state.goal, spend: state.spend }, null, 2);
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = 'governor-advisor-' + new Date(state.snapshot.at).toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
  }
  function importFile(file) {
    if (!file) return;
    file.text().then(function (t) {
      var s = JSON.parse(t);
      if (!s || s.app !== 'kingdom1625-governor-advisor' || !Array.isArray(s.screens)) throw new Error('bad');
      openSaved(s);
    }).catch(function () { state.flash = 'That file isn\'t a Governor Advisor export.'; render(); });
  }

  state.saved = loadSaved();
  render();
})(typeof window !== 'undefined' ? window : this);
