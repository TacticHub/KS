/*
 * Kingdom 1625 Governor Advisor - Phase 1 (inventory)
 * Loaded on demand when the Governor Advisor tab opens.
 *
 * How it works:
 *   1. The player picks screenshots; they are shrunk in the browser.
 *   2. The Worker (/advisor/extract) asks gpt-4.1 to TRANSCRIBE them:
 *      icons, denominations, counts, overview rows - text only, no math.
 *   3. Everything below does the math (deterministic, testable) and the
 *      advice, using the guide's own KvK prep data (KVK_PREP).
 * Screenshots are never stored. Only the confirmed numbers can be saved,
 * and only in this browser.
 */
(function (root) {
  'use strict';

  /* ================= CORE (no DOM - also used by tests) ================= */

  var BAND_ORDER = ['prioritize', 'evaluate', 'maintain', 'defer', 'info'];
  var BAND_LABEL = {
    prioritize: 'Prioritize', evaluate: 'Evaluate', maintain: 'Maintain / Save',
    defer: 'Defer buying', info: 'Not enough info'
  };

  var ICON_KEY = {
    gems: 'gems', truegold_nugget: 'truegold', truegold_dust_pile: 'truegoldDust',
    hero_xp_potion: 'heroXp', stamina_meat: 'stamina', pet_food: 'petFood',
    bread: 'bread', wood: 'wood', stone: 'stone', iron: 'iron', gold_coins: 'gold',
    speedup_general: 'spGeneral', speedup_construction: 'spConstruction',
    speedup_training: 'spTraining', speedup_research: 'spResearch',
    speedup_healing: 'spHealing', speedup_learning: 'spLearning'
  };
  var SPEEDUP_KEYS = ['spGeneral', 'spConstruction', 'spResearch', 'spTraining', 'spHealing', 'spLearning'];
  var NAMES = {
    gems: 'Gems', truegold: 'Truegold', truegoldDust: 'Truegold Dust', heroXp: 'Hero XP',
    stamina: 'Governor Stamina', petFood: 'Pet Food', bread: 'Bread', wood: 'Wood', stone: 'Stone',
    iron: 'Iron', gold: 'Gold', spGeneral: 'General speedups', spConstruction: 'Construction speedups',
    spResearch: 'Research speedups', spTraining: 'Training speedups', spHealing: 'Healing speedups',
    spLearning: 'Learning speedups'
  };
  /* Items whose identity is guessed from an icon alone - always confirmed by the player */
  var ALWAYS_CONFIRM = { truegold: 1, truegoldDust: 1 };
  var CONF_RANK = { high: 2, medium: 1, low: 0 };

  /* "308,492" -> 308492 | "13.21K" -> 13210 (approx) | "" -> null */
  function parseNumber(text) {
    var t = String(text == null ? '' : text).replace(/\s+/g, '').replace(/,/g, '');
    if (!t) return null;
    var m = /^(\d+(?:\.\d+)?)([KMB])?$/i.exec(t);
    if (!m) return null;
    var mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1;
    var value = Math.round(parseFloat(m[1]) * mult);
    return { value: value, approx: !!m[2] };
  }

  /* "85 day(s)6 hr(s)42 min(s)" -> 122802 minutes | "1 hr(s)" -> 60 */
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

  /* Tile denomination: "1 K" -> 1000, "" -> 1 (no label = count is the amount) */
  function parseDenomination(text) {
    var t = String(text == null ? '' : text).trim();
    if (!t) return 1;
    var n = parseNumber(t);
    return n ? n.value : null;
  }

  function worse(a, b) { return CONF_RANK[a] <= CONF_RANK[b] ? a : b; }

  /*
   * screens: the Worker's transcription. confirmations: { key: { value } | { rejected: true } }
   * Returns a snapshot of normalized values with evidence, coverage, conflicts, and review items.
   */
  function buildSnapshot(screens, confirmations) {
    confirmations = confirmations || {};
    var grid = {}, gridConf = {}, gridEvidence = {};
    var overview = {}, seenGridTile = {};
    var types = {}, unidentified = 0, chests = 0, duplicates = 0, partialResourceTiles = 0;

    (screens || []).forEach(function (s) {
      types[s.screen_type] = (types[s.screen_type] || 0) + 1;
      (s.entries || []).forEach(function (e) {
        var key = ICON_KEY[e.icon];
        if (e.kind === 'grid_item') {
          var sig = s.screen_type + '|' + e.icon + '|' + String(e.denomination_text).replace(/\s+/g, '') + '|' + String(e.count_text).replace(/\s+/g, '');
          if (seenGridTile[sig]) { duplicates++; return; }
          seenGridTile[sig] = 1;
          var count = parseNumber(e.count_text);
          if (e.icon === 'resource_chest' || e.icon === 'gold_bar_mystery_chest') { if (count) chests += count.value; return; }
          if (!key || !count) { unidentified++; return; }
          var amount;
          if (key.indexOf('sp') === 0) {
            var mins = parseDuration(e.denomination_text);
            if (mins === null) { unidentified++; return; }
            amount = mins * count.value;
          } else {
            if (/^(bread|wood|stone|iron|gold)$/.test(key)) { partialResourceTiles++; return; } /* overview is the reliable total */
            var d = parseDenomination(e.denomination_text);
            if (d === null) { unidentified++; return; }
            amount = d * count.value;
          }
          grid[key] = (grid[key] || 0) + amount;
          gridConf[key] = gridConf[key] ? worse(gridConf[key], e.confidence) : e.confidence;
          (gridEvidence[key] = gridEvidence[key] || []).push((e.denomination_text ? e.denomination_text + ' x ' : '') + e.count_text);
        } else if (e.kind === 'overview_row') {
          if (!key) { unidentified++; return; }
          var row = { conf: e.confidence, label: e.label_text };
          if (key.indexOf('sp') === 0) {
            row.minutes = parseDuration(e.count_text);
            row.raw = e.count_text;
          } else {
            row.items = parseNumber(e.items_text);
            row.inStock = parseNumber(e.in_stock_text);
            row.raw = 'Items ' + (e.items_text || 'blank') + ', In Stock ' + (e.in_stock_text || 'blank');
          }
          overview[key] = row;
        }
      });
    });

    var values = {}, conflicts = [];
    function put(key, v) { values[key] = v; }

    SPEEDUP_KEYS.forEach(function (k) {
      var g = grid[k], o = overview[k];
      if (g != null) {
        put(k, { value: g, unit: 'min', approx: false, source: 'Backpack Speedups tab', conf: gridConf[k], evidence: gridEvidence[k] });
        if (o && o.minutes != null && Math.abs(o.minutes - g) > Math.max(5, g * 0.01)) {
          conflicts.push({ key: k, a: g, b: o.minutes, note: 'Speedups tab and Overview disagree' });
        }
      } else if (o && o.minutes != null) {
        put(k, { value: o.minutes, unit: 'min', approx: false, source: 'Overview: Speedups', conf: o.conf, evidence: [o.raw] });
      }
    });

    ['gems', 'truegold', 'truegoldDust'].forEach(function (k) {
      if (grid[k] != null) put(k, { value: grid[k], approx: false, source: 'Backpack Resources tab', conf: gridConf[k], evidence: gridEvidence[k] });
    });

    /* Resources: Overview "In Stock" is the total available; Items is backpack items only. Never add them. */
    ['heroXp', 'stamina', 'petFood', 'bread', 'wood', 'stone', 'iron', 'gold'].forEach(function (k) {
      var o = overview[k], g = grid[k];
      if (o && (o.inStock || o.items)) {
        var main = o.inStock || o.items;
        put(k, { value: main.value, approx: main.approx, source: 'Overview: Resources (' + (o.inStock ? 'In Stock' : 'Items') + ')',
          conf: o.conf, evidence: [o.raw], itemsValue: o.items ? o.items.value : null, backpackExact: g != null ? g : null });
      } else if (g != null) {
        put(k, { value: g, approx: false, source: 'Backpack Resources tab (items only)', conf: gridConf[k], evidence: gridEvidence[k], itemsOnly: true });
      } else if (o) {
        put(k, { value: null, blank: true, source: 'Overview: Resources', conf: o.conf, evidence: [o.raw] });
      }
    });

    /* Player confirmations */
    var review = [];
    Object.keys(values).forEach(function (k) {
      var v = values[k], c = confirmations[k];
      if (c && c.rejected) { delete values[k]; return; }
      if (c && typeof c.value === 'number') { v.value = c.value; v.confirmed = true; v.conf = 'high'; return; }
      if (v.blank) return;
      if (ALWAYS_CONFIRM[k] || v.conf !== 'high') {
        review.push({ key: k, name: NAMES[k], value: v.value, unit: v.unit || '', reason: ALWAYS_CONFIRM[k] ? 'identity' : 'readability' });
      }
    });

    return {
      at: Date.now(), types: types, values: values, conflicts: conflicts, review: review,
      unidentified: unidentified, chests: chests, duplicates: duplicates, partialResourceTiles: partialResourceTiles
    };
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
    return String(n);
  }

  /*
   * Recommendation rules (versioned). goal: 'kvk' | 'progression'.
   * kvk = KVK_PREP from the guide (points per speedup minute, chest targets, scoring days).
   */
  var RULES_VERSION = '2026-12-20.1';

  function evaluate(snapshot, goal, kvk) {
    var v = snapshot.values, cards = [];
    var speedPts = 30, topAll = 0, top125 = 0, top4 = 0, ptsSource = 'the KvK tab';
    if (kvk && kvk.points) {
      kvk.points.forEach(function (p) { if (p.key === 'speedupMin' && p.pts) speedPts = p.pts; });
      kvk.chests.forEach(function (c) { var t = c.t[c.t.length - 1]; topAll += t; if (c.day === 1 || c.day === 2 || c.day === 5) top125 += t; if (c.day === 4) top4 = t; });
    }
    var kvkMode = goal === 'kvk';

    /* --- Speedups that score in prep (General, Construction, Research, Training) --- */
    var prepKeys = ['spGeneral', 'spConstruction', 'spResearch', 'spTraining'];
    var prepMin = sumKeys(v, prepKeys);
    if (prepMin !== null) {
      var pts = prepMin * speedPts;
      var cover = topAll ? pts / topAll : null;
      var ev = prepKeys.filter(function (k) { return v[k]; }).map(function (k) { return NAMES[k] + ': ' + days(v[k].value); });
      if (v.spLearning) ev.push('Learning: ' + days(v.spLearning.value) + ' (not counted - check whether it scores as Master skill speedups)');
      ev.push('About ' + big(pts) + ' prep points at ' + speedPts + ' per minute (' + ptsSource + ')');
      var trainingNote = v.spTraining && top4 ? ' Training speedups alone (' + days(v.spTraining.value) + ') are worth about ' + big(v.spTraining.value * speedPts) + ' - Day 4\'s top chest is ' + big(top4) + '.' : '';
      var card = { key: 'speedups', title: 'Speedups (prep-scoring)', evidence: ev, link: '#kvk' };
      if (cover !== null && cover >= 1) {
        card.band = kvkMode ? 'maintain' : 'defer';
        card.reason = kvkMode
          ? 'Your speedups alone are worth about ' + cover.toFixed(1) + 'x every top personal prep chest combined (' + big(topAll) + ' across all 5 days), before any other item. Don\'t buy speedups for KvK - hold them for the prep days.' + trainingNote
          : 'You have deep speedup reserves - time is not your bottleneck. Materials and Truegold usually are. Don\'t buy more speedups; use Construction and Research ones on KvK prep Days 1, 2 and 5 so they score while you upgrade.';
        card.next = kvkMode ? 'Construction and Research on Days 1, 2, 5; Training on Day 4. Check the KvK tab\'s day plan.' : 'Scan an upgrade screen (coming next) to find what actually blocks you.';
      } else if (cover !== null && cover >= 0.5) {
        card.band = 'maintain';
        card.reason = 'Your speedups cover about ' + Math.round(cover * 100) + '% of all top prep chests on their own - other prep items usually make up the rest. Save them for prep days rather than buying more.' + trainingNote;
        card.next = 'Compare with the Backpack tab\'s planners before buying any speedups.';
      } else {
        card.band = 'evaluate';
        card.reason = 'Your speedups cover about ' + Math.round((cover || 0) * 100) + '% of the top prep chests by themselves. Before buying more, check what other prep items you have - Truegold, Mithril, shards, and training also score.' + trainingNote;
        card.next = 'Use the Backpack tab\'s KvK planners to see your full prep picture.';
      }
      cards.push(card);
    } else {
      cards.push({ key: 'speedups', title: 'Speedups', band: 'info', reason: 'No speedup screenshot was read.', next: 'Add Backpack > Speedups (scroll to show every tile).', evidence: [], link: '#backpack' });
    }

    /* --- Healing speedups: KvK battle-day reserve --- */
    if (v.spHealing) {
      cards.push({ key: 'healing', title: 'Healing speedups', band: 'maintain', link: '#kvk',
        reason: 'You hold ' + days(v.spHealing.value) + ' of healing speedups. The guide keeps these for KvK battle day (and events like Flamedragon Tyrant that use your real army). Nothing scanned tells us your battle needs, so hold - don\'t buy.',
        next: 'Check against your alliance\'s battle plan before KvK.', evidence: ['Healing: ' + days(v.spHealing.value)] });
    } else if (prepMin !== null) {
      cards.push({ key: 'healing', title: 'Healing speedups', band: 'evaluate', link: '#kvk',
        reason: 'No healing speedups were read. If your scan showed every speedup tile, you have none saved for KvK battle day.',
        next: 'Make sure the Speedups screenshot shows every tile.', evidence: [] });
    }

    /* --- Truegold and Dust --- */
    var tg = v.truegold, dust = v.truegoldDust;
    if (tg || dust) {
      var unconfirmed = (tg && !tg.confirmed) || (dust && !dust.confirmed);
      var tev = [];
      if (tg) tev.push('Truegold: ' + fmt(tg.value) + (tg.confirmed ? '' : ' (needs your confirmation)'));
      if (dust) tev.push('Truegold Dust: ' + fmt(dust.value) + (dust.confirmed ? '' : ' (needs your confirmation)'));
      if (unconfirmed) {
        cards.push({ key: 'truegold', title: 'Truegold and Dust', band: 'info', link: '#truegold', evidence: tev,
          reason: 'These were read from icons only. Confirm them in the review step before they count.', next: 'Confirm the two gold-colored items.' });
      } else if (kvkMode) {
        cards.push({ key: 'truegold', title: 'Truegold and Dust', band: 'maintain', link: '#kvk', evidence: tev,
          reason: 'Truegold and Dust score on prep Days 1, 2 and 5 when you spend them on Truegold building upgrades and Dust research. Save your next upgrades for those days.',
          next: 'Check the True Gold tab for what your next upgrade costs.' });
      } else {
        cards.push({ key: 'truegold', title: 'Truegold and Dust', band: 'evaluate', link: '#truegold', evidence: tev,
          reason: 'Whether this is enough depends on your next True Gold upgrade. This is often the real progression bottleneck, so it\'s worth checking before buying anything else.',
          next: 'Compare with your next upgrade\'s cost on the True Gold tab. Do the upgrade on a KvK prep day so it also scores.' });
      }
    }

    /* --- Gems --- */
    if (v.gems) {
      cards.push({ key: 'gems', title: 'Gems', band: 'maintain', link: '#backpack',
        evidence: ['Packaged gems in the Backpack: ' + fmt(v.gems.value), 'Gems already in your wallet are not included'],
        reason: 'You hold ' + fmt(v.gems.value) + ' gems in packages. Keep them for a specific goal - nothing scanned shows a shortage that gems should fix.',
        next: 'Spend on a planned target, not on generic bundles.' });
    }

    /* --- Hero XP --- */
    if (v.heroXp) {
      var hx = v.heroXp;
      cards.push({ key: 'heroXp', title: 'Hero XP', band: 'maintain', link: '#heroes',
        evidence: [big(hx.value) + ' ' + (hx.itemsOnly ? 'in Backpack items' : 'in stock') + (hx.itemsValue ? ' (' + big(hx.itemsValue) + ' as items)' : '')],
        reason: 'You hold ' + big(hx.value) + ' Hero XP. Don\'t buy more until you know which heroes need it - the hero roster scan in the next update will tell you.',
        next: 'Level the heroes you actually march with first.' });
    }

    /* --- Stamina --- */
    if (v.stamina) {
      cards.push({ key: 'stamina', title: 'Governor Stamina', band: 'maintain', link: '#backpack',
        evidence: [fmt(v.stamina.value) + (v.stamina.approx ? ' (approximate)' : '') + ' ' + (v.stamina.itemsOnly ? 'in Backpack items' : 'in stock')],
        reason: 'A solid reserve for hunts and events. Events can raise the need, but nothing scanned shows a shortage.', next: 'Keep for event weeks.' });
    }

    /* --- Basic resources and Gold --- */
    var resKeys = ['bread', 'wood', 'stone', 'iron', 'gold'], seenRes = resKeys.filter(function (k) { return v[k] && v[k].value != null; });
    if (seenRes.length) {
      cards.push({ key: 'resources', title: 'Bread, Wood, Stone, Iron and Gold', band: 'defer', link: '#city',
        evidence: seenRes.map(function (k) { return NAMES[k] + ': ' + big(v[k].value) + (v[k].approx ? ' (approx.)' : ''); }).concat(snapshot.chests ? ['Plus ' + fmt(snapshot.chests) + ' unopened resource chests (not counted)'] : []),
        reason: 'Big reserves aren\'t proof you have enough for every upgrade, but nothing scanned shows a shortage. Don\'t buy resource packs unless an upgrade screen shows you\'re short.',
        next: 'Check an upgrade\'s cost before buying resources.' });
    } else {
      cards.push({ key: 'resources', title: 'Bread, Wood, Stone, Iron and Gold', band: 'info', link: '#backpack', evidence: [],
        reason: 'Not scanned. The Backpack grid only shows these in pieces, so they aren\'t totaled.',
        next: 'Optional: add Backpack > chart icon > Overview: Resources (top and bottom).' });
    }

    if (v.petFood && v.petFood.value != null) {
      cards.push({ key: 'petFood', title: 'Pet Food', band: 'info', link: '#pets', evidence: [big(v.petFood.value) + ' in stock'],
        reason: 'We can see your Pet Food but not your pets yet, so there\'s no way to judge whether it\'s enough.', next: 'Pet scans may come in a later update.' });
    }

    /* Coming next: gear and heroes */
    cards.push({ key: 'gear', title: 'Governor Gear, Charms and Heroes', band: 'info', link: '#combat', evidence: [],
      reason: (snapshot.types.governor_profile || snapshot.types.heroes_roster)
        ? 'We recognized your Governor Profile or Heroes screenshots, but reading gear and heroes is the next update. These are often where the real gains are.'
        : 'Gear, Charms and Heroes aren\'t read yet - that\'s the next update. These are often where the real gains are.',
      next: 'Until then, check the Combat and Heroes tabs.' });

    cards.forEach(function (c, i) { c.order = i; });
    cards.sort(function (a, b) { return BAND_ORDER.indexOf(a.band) - BAND_ORDER.indexOf(b.band) || a.order - b.order; });
    return { goal: goal, rulesVersion: RULES_VERSION, cards: cards };
  }

  var core = {
    parseNumber: parseNumber, parseDuration: parseDuration, parseDenomination: parseDenomination,
    buildSnapshot: buildSnapshot, evaluate: evaluate, sumKeys: sumKeys, BAND_LABEL: BAND_LABEL, NAMES: NAMES
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = core; return; }
  root.GovernorAdvisorCore = core;

  /* ================= UI ================= */

  var STORE_KEY = 'ga-snapshot-v1';
  var MAX_IMAGES = 6, MAX_SIDE = 2000;
  var app = document.getElementById('gaApp');
  if (!app) return;

  var state = { files: [], screens: null, confirmations: {}, snapshot: null, goal: null, busy: false, remaining: null, saved: null };

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function workerUrl() { try { return WORKER_URL; } catch (e) { return 'https://bbq-kingshot.burseer.workers.dev'; } }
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
  function clearSaved() { try { localStorage.removeItem(STORE_KEY); } catch (e) {} }
  function ageText(at) {
    var d = Math.floor((Date.now() - at) / 86400000);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago';
  }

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

  /* ---------- Rendering ---------- */
  function render() {
    var h = '';
    var saved = state.saved;
    if (saved && !state.snapshot) {
      h += '<div class="ga-card ga-saved"><strong>Saved scan from ' + esc(new Date(saved.at).toLocaleDateString()) + '</strong> (' + ageText(saved.at) + ')' +
        (Date.now() - saved.at > 7 * 86400000 ? '<div class="ga-stale">This is over a week old - inventories change fast. Consider a fresh scan.</div>' : '') +
        '<div class="ga-actions"><button type="button" class="ga-btn" data-act="open-saved">View results</button>' +
        '<button type="button" class="ga-btn ga-btn-ghost" data-act="delete-saved">Delete saved scan</button></div></div>';
    }

    if (!state.snapshot) {
      h += renderChecklist() + renderUpload();
    } else {
      if (state.snapshot.review.length) h += renderReview();
      h += renderGoal();
      if (state.goal && !state.snapshot.review.length) h += renderResults();
    }
    app.innerHTML = h;
    bind();
  }

  function renderChecklist() {
    return '<div class="ga-card"><div class="ga-step">Step 1 - Take your screenshots</div>' +
      '<p class="ga-p">Read this list first, then take them all in one trip into the game.</p>' +
      '<ol class="ga-list">' +
      '<li><strong>Backpack &gt; Speedups tab.</strong> Show every tile - scroll and take a second screenshot if they don\'t all fit.</li>' +
      '<li><strong>Backpack &gt; Resources tab,</strong> scrolled to the top (Gems, Truegold, Hero XP).</li>' +
      '<li><em>Optional:</em> <strong>Backpack &gt; chart icon (top right) &gt; Resources</strong>, top and bottom of the list. Adds Bread, Wood, Stone, Iron and Gold totals.</li>' +
      '</ol>' +
      '<p class="ga-note">Governor Profile and Heroes screenshots are recognized but not read yet - gear and heroes come in the next update. You can blur your name and ID; we don\'t need them.</p></div>';
  }

  function renderUpload() {
    var thumbs = state.files.map(function (f, i) {
      return '<div class="ga-thumb"><img src="' + f.preview + '" alt="Screenshot ' + (i + 1) + '"><button type="button" class="ga-x" data-act="remove" data-i="' + i + '" aria-label="Remove screenshot ' + (i + 1) + '">&times;</button></div>';
    }).join('');
    return '<div class="ga-card"><div class="ga-step">Step 2 - Upload</div>' +
      '<label class="ga-btn ga-file">Choose screenshots<input type="file" id="gaFiles" accept="image/png,image/jpeg,image/webp" multiple></label>' +
      '<span class="ga-count">' + state.files.length + ' of ' + MAX_IMAGES + '</span>' +
      (thumbs ? '<div class="ga-thumbs">' + thumbs + '</div>' : '') +
      '<label class="ga-consent"><input type="checkbox" id="gaConsent"' + (state.consent ? ' checked' : '') + '> Send these screenshots to the AI reader (OpenAI, through our server) to read the numbers. They are not stored.</label>' +
      '<button type="button" class="ga-btn ga-go" data-act="scan"' + (state.files.length && state.consent && !state.busy ? '' : ' disabled') + '>' + (state.busy ? 'Reading your screenshots...' : 'Read my screenshots') + '</button>' +
      (state.error ? '<div class="sg-calc-out warn ga-msg">' + esc(state.error) + '</div>' : '') +
      (state.remaining != null ? '<p class="ga-note">' + state.remaining + ' scan' + (state.remaining === 1 ? '' : 's') + ' left today on this device.</p>' : '<p class="ga-note">10 scans a day per device. Resets at 00:00 UTC.</p>') +
      '</div>';
  }

  function renderReview() {
    var rows = state.snapshot.review.map(function (r) {
      var isMin = r.unit === 'min';
      return '<div class="ga-review-row"><div><strong>' + esc(r.name) + '</strong>' +
        '<div class="ga-note">' + (r.reason === 'identity' ? 'We read this from the icon - is this the right item and amount?' : 'This reading was hard to see - is it right?') + '</div></div>' +
        '<label class="ga-inline">' + (isMin ? 'Minutes' : 'Amount') + ' <input type="number" min="0" inputmode="numeric" data-review="' + esc(r.key) + '" value="' + esc(r.value) + '"></label>' +
        '<div class="ga-actions"><button type="button" class="ga-btn" data-act="confirm" data-key="' + esc(r.key) + '">Looks right</button>' +
        '<button type="button" class="ga-btn ga-btn-ghost" data-act="reject" data-key="' + esc(r.key) + '">Not this item</button></div></div>';
    }).join('');
    return '<div class="ga-card"><div class="ga-step">Step 3 - Check ' + state.snapshot.review.length + ' reading' + (state.snapshot.review.length === 1 ? '' : 's') + '</div>' + rows + '</div>';
  }

  function renderGoal() {
    function opt(id, label, sub) {
      return '<button type="button" class="ga-goal' + (state.goal === id ? ' on' : '') + '" data-act="goal" data-goal="' + id + '" aria-pressed="' + (state.goal === id) + '"><strong>' + label + '</strong><span>' + sub + '</span></button>';
    }
    return '<div class="ga-card"><div class="ga-step">' + (state.snapshot.review.length ? 'Then - ' : 'Step 3 - ') + 'Pick your goal</div>' +
      '<div class="ga-goals">' + opt('kvk', 'KvK readiness', 'What to hold for prep days and battle') + opt('progression', 'Progression', 'What\'s really holding your account back') + '</div>' +
      (state.goal ? '' : '<p class="ga-note">Your results appear once you pick one. You can switch anytime.</p>') + '</div>';
  }

  function renderResults() {
    var res = evaluate(state.snapshot, state.goal, root.KVK_PREP || (typeof KVK_PREP !== 'undefined' ? KVK_PREP : null));
    var snap = state.snapshot;
    var top = res.cards.filter(function (c) { return c.band === 'prioritize' || c.band === 'evaluate'; });
    var hold = res.cards.filter(function (c) { return c.band === 'maintain' || c.band === 'defer'; });
    var summary = (hold.length ? 'Your scan shows strong reserves in ' + hold.map(function (c) { return c.title.toLowerCase(); }).slice(0, 3).join(', ') + ' - no need to buy more of those. ' : '') +
      (top.length ? 'Worth a closer look: ' + top.map(function (c) { return c.title.toLowerCase(); }).join(', ') + '.' : 'Nothing scanned needs buying right now.');
    var h = '<div class="ga-card ga-summary"><div class="ga-step">Your results - ' + (state.goal === 'kvk' ? 'KvK readiness' : 'Progression') + '</div><p class="ga-p">' + esc(summary) + '</p>' +
      (state.goal === 'kvk' ? '<p class="ga-note">Kingdom 1625 is KvK-first: this view uses the KvK tab\'s prep points and chest targets.</p>' : '') + '</div>';
    h += res.cards.map(function (c) {
      return '<div class="ga-result ga-band-' + c.band + '"><div class="ga-result-head"><span class="ga-badge">' + BAND_LABEL[c.band] + '</span><strong>' + esc(c.title) + '</strong></div>' +
        '<p class="ga-p">' + esc(c.reason) + '</p>' +
        (c.evidence && c.evidence.length ? '<details class="ga-ev"><summary>What this is based on</summary><ul>' + c.evidence.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>' : '') +
        '<p class="ga-next"><strong>Next:</strong> ' + esc(c.next) + (c.link ? ' <a href="' + c.link + '">Open guide section</a>' : '') + '</p></div>';
    }).join('');

    var cov = [];
    var labels = { backpack_resources_grid: 'Backpack Resources', backpack_speedups_grid: 'Backpack Speedups', overview_resources: 'Overview: Resources', overview_speedups: 'Overview: Speedups', governor_profile: 'Governor Profile (next update)', heroes_roster: 'Heroes (next update)', backpack_other_tab: 'Other Backpack tab (not used)', not_kingshot_or_unknown: 'Not recognized' };
    Object.keys(snap.types).forEach(function (t) { cov.push(esc(labels[t] || t) + (snap.types[t] > 1 ? ' x' + snap.types[t] : '')); });
    var vals = Object.keys(snap.values).map(function (k) {
      var x = snap.values[k];
      return '<tr><td>' + esc(core.NAMES[k] || k) + '</td><td>' + (x.value == null ? 'blank' : (x.unit === 'min' ? days(x.value) : fmt(x.value)) + (x.approx ? ' (approx.)' : '')) + '</td><td>' + esc(x.source) + (x.confirmed ? ' - confirmed by you' : '') + '</td></tr>';
    }).join('');
    h += '<details class="ga-card ga-details"><summary>Scan details</summary>' +
      '<p class="ga-note"><strong>Screens read:</strong> ' + (cov.join(', ') || 'none') + '</p>' +
      (snap.duplicates ? '<p class="ga-note">' + snap.duplicates + ' repeated tile' + (snap.duplicates === 1 ? '' : 's') + ' from overlapping screenshots counted once.</p>' : '') +
      (snap.unidentified ? '<p class="ga-note">' + snap.unidentified + ' item' + (snap.unidentified === 1 ? '' : 's') + ' couldn\'t be identified and were left out.</p>' : '') +
      (snap.conflicts.length ? '<p class="ga-note">Screens disagreed on: ' + snap.conflicts.map(function (c) { return esc(core.NAMES[c.key] || c.key); }).join(', ') + ' - we used the Backpack tab.</p>' : '') +
      '<div class="tg-table-wrap"><table class="tg-table"><thead><tr><th>Item</th><th>Amount</th><th>From</th></tr></thead><tbody>' + vals + '</tbody></table></div>' +
      '<p class="ga-note">Rules version ' + RULES_VERSION + '. Advice is based on the guide\'s KvK data and what you scanned - not on game data we can\'t see.</p></details>';

    h += '<div class="ga-card"><div class="ga-actions">' +
      '<button type="button" class="ga-btn" data-act="save">Save on this device</button>' +
      '<button type="button" class="ga-btn ga-btn-ghost" data-act="export">Export</button>' +
      '<label class="ga-btn ga-btn-ghost ga-file">Import<input type="file" id="gaImport" accept="application/json,.json"></label>' +
      '<button type="button" class="ga-btn ga-btn-ghost" data-act="restart">New scan</button>' +
      '</div>' + (state.flash ? '<p class="ga-note">' + esc(state.flash) + '</p>' : '') +
      '<p class="ga-note">Saving keeps only the numbers above, in this browser. No screenshots, names or IDs.</p></div>';
    return h;
  }

  /* ---------- Events ---------- */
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
    else if (act === 'goal') { state.goal = b.getAttribute('data-goal'); render(); }
    else if (act === 'confirm' || act === 'reject') {
      var key = b.getAttribute('data-key');
      if (act === 'reject') state.confirmations[key] = { rejected: true };
      else {
        var inp = app.querySelector('[data-review="' + key + '"]');
        var n = inp ? Math.max(0, Math.round(Number(inp.value))) : NaN;
        if (!isFinite(n)) return;
        state.confirmations[key] = { value: n };
      }
      state.snapshot = buildSnapshot(state.screens, state.confirmations);
      render();
    }
    else if (act === 'save') {
      var ok = save({ v: 1, at: state.snapshot.at, screens: state.screens, confirmations: state.confirmations, goal: state.goal });
      state.saved = ok ? loadSaved() : state.saved;
      state.flash = ok ? 'Saved on this device.' : 'Could not save - your browser may block storage.';
      render();
    }
    else if (act === 'export') exportSnapshot();
    else if (act === 'restart') { state.snapshot = null; state.screens = null; state.confirmations = {}; state.files = []; state.error = ''; render(); }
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
        state.screens = x.d.screens || [];
        state.confirmations = {};
        state.snapshot = buildSnapshot(state.screens, state.confirmations);
        var useful = Object.keys(state.snapshot.values).length;
        if (!useful) {
          state.snapshot = null;
          state.error = 'We couldn\'t find any Backpack numbers in those screenshots. Check the list in Step 1 and try again.';
        } else {
          state.files = [];
        }
        render();
        app.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function (e) { state.busy = false; state.error = (e && e.message) || 'Network problem - try again.'; render(); });
  }

  function openSaved(s) {
    if (!s || !s.screens) return;
    state.screens = s.screens; state.confirmations = s.confirmations || {}; state.goal = s.goal || null;
    state.snapshot = buildSnapshot(state.screens, state.confirmations);
    state.snapshot.at = s.at;
    render();
  }

  function exportSnapshot() {
    var data = JSON.stringify({ v: 1, app: 'kingdom1625-governor-advisor', at: state.snapshot.at, screens: state.screens, confirmations: state.confirmations, goal: state.goal }, null, 2);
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
