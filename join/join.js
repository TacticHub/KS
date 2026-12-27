/*
 * Kingdom 1625 - Join 1625 recruitment videos
 * Loaded on demand when the Join 1625 tab opens.
 *
 *   Gallery: approved videos from the Worker (/join/videos). Links like
 *   #join-7 open straight to video 7.
 *   Sharing: one button per platform (PLATFORMS below). TikTok, Instagram and
 *   YouTube need the video itself: phones get the share menu with it attached,
 *   computers download it and open the upload page. The others get a link post.
 *   Text is copied wherever a website isn't allowed to fill it in.
 *   Upload: sent in pieces with retries. Anything that isn't already an H.264
 *   MP4 (MOV, HEVC, WebM, MKV, 3GP, TS...) is converted on the player's device
 *   first with Mediabunny (join/mediabunny*.min.js, MPL-2.0, https://mediabunny.dev,
 *   loaded only when someone picks a video). Uploads are up to 250 MB. Nothing is
 *   public until it is approved on join/approve.html.
 */
(function () {
  'use strict';
  var app = document.getElementById('joinApp');
  var form = document.getElementById('joinUpload');
  if (!app || !form) return;

  var API = (typeof WORKER_URL !== 'undefined' ? WORKER_URL : 'https://bbq-kingshot.burseer.workers.dev') + '/join';
  var SITE = 'https://tactichub.github.io/KS/';
  var MAX = 250 * 1024 * 1024, MAX_PICK = 1024 * 1024 * 1024;
  var videos = [], settings = null, current = null, shareFile = null, shareJob = null, uploading = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function mb(n) { return n < 1048576 ? 'under 1 MB' : Math.round(n / 1048576) + ' MB'; }
  function time(s) { return s ? Math.floor(s / 60) + ':' + ('0' + Math.round(s % 60)).slice(-2) : ''; }
  function link(v) { return SITE + '#join-' + v.id; }
  function fill(t, v) { return String(t).split('{group}').join(settings.group).split('{link}').join(link(v)); }
  function caption(v) { return (v.caption ? v.caption + '\n\n' : '') + fill(settings.caption, v); }
  /* The invite with this video's own link in it, for posts that share a link */
  function invite(v, short) {
    var t = short ? fill(settings.caption, v) : caption(v), own = t.replace(/#join(?![\w-])/g, '#join-' + v.id).replace(/Watch more:/g, 'Watch:');
    return own.indexOf(link(v)) >= 0 ? own : own + '\n\n' + link(v);
  }
  /* For services that add the link themselves */
  function inviteOnly(v) { return invite(v).split(link(v)).join('').replace(/\s*Watch:\s*$/, '').trim(); }
  var enc = encodeURIComponent;
  /* file: needs the video itself, page = where to upload it on a computer.
     url: opens a ready-made post. paste: copies the invite and opens the app.
     text: no web address to post to, so phones open the share menu with the invite.
     here: opens the phone's or computer's own app. more: shown under "More places". */
  var PLATFORMS = [
    { id: 'tiktok', name: 'TikTok', file: 1, page: 'https://www.tiktok.com/upload' },
    { id: 'instagram', name: 'Instagram', file: 1, page: 'https://www.instagram.com/' },
    { id: 'youtube', name: 'YouTube', file: 1, page: 'https://www.youtube.com/upload' },
    /* Facebook drops everything after #, so it gets ?join=7, which the guide turns back into #join-7 */
    { id: 'facebook', name: 'Facebook', copy: 1, url: function (v) { return 'https://www.facebook.com/sharer/sharer.php?u=' + enc(SITE + '?join=' + v.id); } },
    { id: 'discord', name: 'Discord', paste: 1, page: 'https://discord.com/channels/@me' },
    { id: 'whatsapp', name: 'WhatsApp', url: function (v) { return 'https://wa.me/?text=' + enc(invite(v)); } },
    { id: 'x', name: 'X', url: function (v) { return 'https://x.com/intent/post?text=' + enc(invite(v, true)); } },
    { id: 'reddit', name: 'Reddit', url: function (v) { return 'https://www.reddit.com/submit?url=' + enc(link(v)) + '&title=' + enc(v.title + ' - Join Kingdom 1625'); } },
    { id: 'telegram', name: 'Telegram', url: function (v) { return 'https://t.me/share/url?url=' + enc(link(v)) + '&text=' + enc(inviteOnly(v)); } },
    { id: 'line', name: 'LINE', url: function (v) { return 'https://social-plugins.line.me/lineit/share?url=' + enc(link(v)) + '&text=' + enc(inviteOnly(v)); } },
    { id: 'snapchat', name: 'Snapchat', more: 1, file: 1, page: 'https://www.snapchat.com/' },
    { id: 'messenger', name: 'Messenger', more: 1, text: 1 },
    { id: 'kakaotalk', name: 'KakaoTalk', more: 1, text: 1 },
    { id: 'wechat', name: 'WeChat', more: 1, text: 1 },
    { id: 'viber', name: 'Viber', more: 1, text: 1 },
    { id: 'vk', name: 'VK', more: 1, url: function (v) { return 'https://vk.com/share.php?url=' + enc(link(v)) + '&title=' + enc(v.title + ' - Join Kingdom 1625'); } },
    { id: 'threads', name: 'Threads', more: 1, url: function (v) { return 'https://www.threads.com/intent/post?text=' + enc(invite(v, true)); } },
    { id: 'bluesky', name: 'Bluesky', more: 1, url: function (v) { return 'https://bsky.app/intent/compose?text=' + enc(invite(v, true)); } },
    { id: 'sms', name: 'your messages', label: 'Text message', more: 1, here: function (v) { return 'sms:?&body=' + enc(invite(v)); } },
    { id: 'email', name: 'your email', label: 'Email', more: 1, here: function (v) { return 'mailto:?subject=' + enc('Come play with us in Kingdom 1625') + '&body=' + enc(invite(v)); } }
  ];
  function btnText(p) { return p.label || 'Share to ' + p.name; }
  function shareButtons(more) {
    return PLATFORMS.filter(function (p) { return !!p.more === more; }).map(function (p) {
      return '<button type="button" class="jn-btn' + (more ? ' jn-ghost' : '') + '" data-to="' + p.id + '">' + btnText(p) + '</button>';
    }).join('');
  }
  function platform(id) { return PLATFORMS.filter(function (p) { return p.id === id; })[0]; }
  function token() { return typeof deviceToken === 'function' ? deviceToken() : null; }
  function headers(extra) { var h = extra || {}, t = token(); if (t) h['X-MT-Token'] = t; return h; }

  var toastEl;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'sec-link-toast'; toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastEl._t); toastEl._t = setTimeout(function () { toastEl.classList.remove('show'); }, 3200);
  }
  function copy(text, msg) {
    var old = function () {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove(); if (!ok) throw new Error('copy');
    };
    var p = navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(text).catch(old) : Promise.resolve().then(old);
    return p.then(function () { if (msg) toast(msg); return true; }, function () { toast('Copy didn\'t work - press and hold the text to copy it'); return false; });
  }

  /* ================= GALLERY ================= */
  function hashId() { var m = /^#join-(\d{1,9})$/.exec(location.hash); return m ? Number(m[1]) : 0; }
  function find(id) { return videos.filter(function (v) { return v.id === id; })[0] || null; }
  function by(v) { return '[' + esc(v.tag) + '] ' + esc(v.name); }

  function renderGallery() {
    if (!videos.length) {
      app.innerHTML = '<div class="jn-empty"><strong>The first videos are on their way.</strong><p>Made one? Add it below and be the first on the page.</p></div>';
      return;
    }
    app.innerHTML = '<div id="jnPlayer" class="jn-player"></div>'
      + (videos.length > 1 ? '<div class="jn-more">All videos</div><div class="jn-grid">' + videos.map(function (v) {
        return '<div class="jn-item"><button type="button" class="jn-card" data-id="' + v.id + '">'
          + '<span class="jn-thumb">' + (v.poster ? '<img src="' + API + '/poster/' + v.id + '" alt="" loading="lazy" decoding="async">' : '')
          + '<span class="jn-play" aria-hidden="true">&#9654;</span>' + (v.duration ? '<span class="jn-time">' + time(v.duration) + '</span>' : '') + '</span>'
          + '<span class="jn-card-title">' + esc(v.title) + '</span><span class="jn-by">' + by(v) + '</span></button>'
          + '<button type="button" class="jn-card-share" data-share-id="' + v.id + '" aria-label="Share ' + esc(v.title) + '">Share</button></div>';
      }).join('') + '</div>' : '');
  }

  function select(v, opts) {
    opts = opts || {};
    current = v; shareFile = null;
    if (shareJob) { shareJob.abort(); shareJob = null; }
    var box = $('jnPlayer'); if (!box) return;
    var src = API + '/video/' + v.id;
    box.innerHTML = (opts.note ? '<p class="jn-note jn-warn">' + esc(opts.note) + '</p>' : '')
      + '<div class="jn-frame"><video id="jnVideo" controls playsinline preload="metadata" src="' + src + '"' + (v.poster ? ' poster="' + API + '/poster/' + v.id + '"' : '') + '></video></div>'
      + '<div class="jn-title">' + (v.featured ? '<span class="jn-badge">Featured</span> ' : '') + esc(v.title) + '</div>'
      + '<p class="jn-by">By ' + by(v) + (v.players ? ' &middot; Featuring ' + esc(v.players) : '') + '</p>'
      + '<div class="jn-cta"><strong>Want to join 1625?</strong><p>Message any R4 in VIP before the next Kingdom Transfer.</p><p class="jn-note">For players in Transfer Group ' + esc(settings.group) + '.</p></div>'
      + '<div class="jn-share" id="jnShare"><div class="jn-more">Share this video</div><div class="jn-actions">'
      + shareButtons(false)
      + '<button type="button" class="jn-btn jn-wide" data-copy="world">Copy for World / Transfer Chat</button>'
      + (canShareFiles() ? '<button type="button" class="jn-btn" data-to="more">Any other app</button>' : '') + '</div>'
      + '<details class="jn-details jn-places"><summary>More places to share</summary><div class="jn-actions">' + shareButtons(true) + '</div></details>'
      + '<p class="jn-note jn-status" id="jnShareNote" role="status"></p></div>'
      + '<div class="jn-actions jn-plain"><a class="jn-btn jn-ghost" id="jnDown" href="' + src + '?dl=1">Download (' + mb(v.size) + ')</a>'
      + '<button type="button" class="jn-btn jn-ghost" data-copy="caption">Copy caption</button>'
      + '<button type="button" class="jn-btn jn-ghost" data-copy="link">Copy link</button></div>'
      + '<details class="jn-details"><summary>See the sharing text</summary><div class="jn-label">Caption for social media</div><div class="jn-text">' + esc(caption(v)) + '</div>'
      + '<div class="jn-label">World / Transfer Chat</div><div class="jn-text">' + esc(fill(settings.worldChat, v)) + '</div>'
      + '<div class="jn-label">World / Transfer Chat, shorter</div><div class="jn-text">' + esc(fill(settings.worldChatShort, v)) + '</div>'
      + '<button type="button" class="jn-btn jn-ghost jn-small" data-copy="short">Copy the shorter one</button></details>';
    $('jnVideo').addEventListener('error', function () {
      if (current === v) $('jnShareNote').textContent = 'This video can\'t play in this browser. Try downloading it.';
    });
    app.querySelectorAll('.jn-card').forEach(function (c) { c.classList.toggle('on', Number(c.dataset.id) === v.id); });
    if (opts.scroll) box.scrollIntoView({ block: 'start', behavior: opts.smooth ? 'smooth' : 'instant' });
  }

  /* Phones only open the share menu within a few seconds of a tap, and the video has to
     download first. A small video opens the menu in one tap; a big one needs a second. */
  function canShareFiles() {
    try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.mp4', { type: 'video/mp4' })] })); } catch (e) { return false; }
  }
  function say(t) { var n = $('jnShareNote'); if (n) n.textContent = t; }
  function openPage(url, name) {
    var w = window.open(url, '_blank');
    if (w) { try { w.opener = null; } catch (e) {} return; }
    var n = $('jnShareNote'), a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open ' + name;
    n.appendChild(document.createTextNode(' ')); n.appendChild(a);
  }
  function shareTo(id) {
    var v = current, p = platform(id) || { id: 'more', name: 'an app', file: 1 };
    if (p.url) {
      if (p.copy) copy(invite(v));
      say(p.copy ? p.name + ' doesn\'t let websites fill in the text, so the invite is copied. Paste it above the link.' : 'Your ' + p.name + ' post is filled in. Check it, then send it.');
      return openPage(p.url(v), p.name);
    }
    if (p.here) { say('Opening ' + p.name + ' with the invite filled in.'); location.href = p.here(v); return; }
    if (p.text) {
      copy(invite(v));
      if (!navigator.share || !window.matchMedia('(pointer: coarse)').matches) return say('The invite and video link are copied. Open ' + p.name + ' and paste.');
      say('Pick ' + p.name + ' in the menu. The invite is also copied, in case you need to paste it.');
      return navigator.share({ text: invite(v) }).then(function () { toast('Shared - thank you!'); }, function () {});
    }
    if (p.paste) {
      return copy(invite(v), 'Invite copied').then(function (ok) {
        say(ok ? 'The invite and video link are copied. Pick a channel in ' + p.name + ' and paste.' : 'Copy the text below, then paste it in ' + p.name + '.');
        openPage(p.page, p.name);
      });
    }
    if (!canShareFiles()) {
      return copy(caption(v), 'Caption copied').then(function () {
        say('The video is downloading and the caption is copied. Add the video in ' + p.name + ', then paste the caption.');
        $('jnDown').click();
        openPage(p.page, p.name);
      });
    }
    copy(caption(v));
    if (shareFile) return sendFile(p);
    getFile(p);
  }
  function sendFile(p) {
    var pick = p.id === 'more' ? 'Pick an app' : 'Pick ' + p.name;
    say('Caption copied. ' + pick + ' in the menu, then paste it into your post.');
    navigator.share({ files: [shareFile] }).then(function () { toast('Shared - thank you!'); }, function (e) {
      if (!e || e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') { label(p, 'Ready - tap again', false); say('The video is ready and the caption is copied. Tap again to open the share menu.'); return; }
      say('Your phone couldn\'t open the share menu. Use Download, then post it from your gallery. The caption is copied.');
    });
  }
  function label(p, text, busy) {
    app.querySelectorAll('[data-to]').forEach(function (b) {
      var q = platform(b.dataset.to);
      b.disabled = !!busy && !!(!q || q.file);
      b.textContent = b.dataset.to === p.id && text ? text : q ? btnText(q) : 'Any other app';
    });
  }
  function getFile(p) {
    if (shareJob) return;
    var v = current, ctl = shareJob = new AbortController();
    label(p, 'Getting ready...', true);
    say('Caption copied. Getting the video ready to attach.');
    fetch(API + '/video/' + v.id, { signal: ctl.signal }).then(function (r) {
      if (!r.ok) throw new Error('load');
      if (!r.body || !r.body.getReader) return r.blob();
      var rd = r.body.getReader(), parts = [], got = 0;
      return (function next() {
        return rd.read().then(function (x) {
          if (x.done) return new Blob(parts, { type: 'video/mp4' });
          parts.push(x.value); got += x.value.length;
          if (shareJob === ctl) label(p, 'Getting ready ' + Math.min(99, Math.round(got / v.size * 100)) + '%', true);
          return next();
        });
      })();
    }).then(function (blob) {
      if (shareJob !== ctl) return;
      shareJob = null; shareFile = new File([blob], 'join-1625-video-' + v.id + '.mp4', { type: 'video/mp4' });
      label(p, '', false);
      sendFile(p); /* opens right away if the download was quick; otherwise asks for one more tap */
    }).catch(function () {
      if (shareJob !== ctl) return;
      shareJob = null; label(p, '', false);
      say('The video didn\'t finish loading. Check your connection and tap again.');
    });
  }

  app.addEventListener('click', function (e) {
    var card = e.target.closest('.jn-card'), c = e.target.closest('[data-copy]'), to = e.target.closest('[data-to]'), sh = e.target.closest('[data-share-id]');
    if (card) {
      var v = find(Number(card.dataset.id));
      if (history.replaceState) history.replaceState(null, '', '#join-' + v.id);
      select(v, { scroll: true, smooth: true });
      var p = $('jnVideo').play(); if (p && p.catch) p.catch(function () {});
    } else if (to) shareTo(to.dataset.to);
    else if (sh) {
      select(find(Number(sh.dataset.shareId)));
      if (history.replaceState) history.replaceState(null, '', '#join-' + current.id);
      $('jnShare').scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    else if (e.target.closest('#jnRetry')) loadVideos();
    else if (c) {
      var k = c.dataset.copy;
      if (k === 'caption') copy(caption(current), 'Caption copied');
      else if (k === 'world') copy(fill(settings.worldChat, current), 'Copied - paste it in World Chat or Transfer Chat');
      else if (k === 'short') copy(fill(settings.worldChatShort, current), 'Copied - paste it in World Chat or Transfer Chat');
      else copy(link(current), 'Link copied');
    }
  });

  function openFromHash(first) {
    var id = hashId(); if (!videos.length) return;
    var v = id ? find(id) : null;
    if (first || id) select(v || videos[0], { scroll: !!id, note: id && !v ? 'That video isn\'t available anymore. Here\'s another one.' : '' });
  }
  /* The guide scrolls to its tab bar while the page finishes loading. Someone who opened a
     video link should end up on the video, so go back to it until they scroll themselves. */
  function holdOnVideo() {
    var stop = false, events = ['touchstart', 'wheel', 'keydown', 'mousedown'];
    events.forEach(function (n) { window.addEventListener(n, function () { stop = true; }, { once: true, passive: true }); });
    function jump() { var p = $('jnPlayer'); if (!stop && p) p.scrollIntoView({ block: 'start', behavior: 'instant' }); }
    [0, 200, 600, 1200].forEach(function (t) { setTimeout(jump, t); });
    if (document.readyState !== 'complete') window.addEventListener('load', function () { [60, 400].forEach(function (t) { setTimeout(jump, t); }); });
  }
  function loadVideos() {
    app.innerHTML = '<p class="jn-note">Loading videos...</p>';
    fetch(API + '/videos').then(function (r) { if (!r.ok) throw new Error('load'); return r.json(); }).then(function (d) {
      videos = d.videos || []; settings = d.settings;
      form.hidden = !d.ready; $('joinSoon').hidden = !!d.ready;
      renderGallery(); openFromHash(true);
      if (hashId()) holdOnVideo();
    }).catch(function () {
      app.innerHTML = '<div class="jn-empty"><strong>The videos didn\'t load.</strong><p>Check your connection.</p><button type="button" class="jn-btn" id="jnRetry">Try again</button></div>';
    });
  }
  window.addEventListener('hashchange', function () { if (hashId()) openFromHash(false); });
  window.addEventListener('tabshown', function (e) { if (e.detail !== 'join') { var v = $('jnVideo'); if (v) v.pause(); } });

  /* ================= UPLOAD ================= */
  var file = null, meta = {};
  function msg(text, bad) { var m = $('jnMsg'); m.textContent = text || ''; m.className = 'jn-note' + (bad ? ' jn-warn' : ''); }

  /* Reads length and size, and grabs a frame for the thumbnail */
  function inspect(f) {
    return new Promise(function (done) {
      var v = document.createElement('video'), url = URL.createObjectURL(f), out = {}, over = false;
      function end() { if (over) return; over = true; clearTimeout(t); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); done(out); }
      var t = setTimeout(end, 12000);
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.onerror = end;
      v.onloadeddata = function () {
        out = { duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight };
        v.currentTime = Math.min(3, (out.duration || 0) * 0.2);
      };
      v.onseeked = function () {
        try {
          var s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
          c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          out.poster = c.toDataURL('image/jpeg', 0.78);
        } catch (e) {}
        end();
      };
      v.src = url;
    });
  }

  /* ---------- Any video to an MP4 that plays everywhere, on the player's device ---------- */
  var tools = {}, converting = null, EXPORT = ' Export it as MP4 and pick it again.';
  function oops(t) { var e = new Error(t); e.plain = true; return e; }
  function loadTool(name) {
    if (!tools[name]) tools[name] = new Promise(function (ok, fail) {
      var js = document.createElement('script'); js.src = 'join/' + name + '.min.js?v=1.66.8';
      js.onload = ok;
      js.onerror = function () { delete tools[name]; js.remove(); fail(oops('The video converter didn\'t load. Check your connection and pick the video again.')); };
      document.body.appendChild(js);
    });
    return tools[name];
  }
  /* Returns { file, changed, risky }. H.264 is repackaged without quality loss in seconds; other
     kinds, and files too big to upload, are re-encoded to H.264. risky: some phones may not play it. */
  async function toMp4(f, isMp4, job, onProgress) {
    await loadTool('mediabunny');
    var M = window.Mediabunny, input = new M.Input({ source: new M.BlobSource(f), formats: M.ALL_FORMATS });
    try {
      if (!(await input.canRead())) throw oops('We can\'t read that kind of video here.' + EXPORT);
      var vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
      if (!vt) throw oops('We couldn\'t find a video in that file.' + EXPORT);
      var big = f.size > MAX * 0.96, sound = !at || at.codec === 'aac' || at.codec === 'mp3';
      if (isMp4 && !big && vt.codec === 'avc' && sound) return { file: f };
      if (at && at.codec !== 'aac' && !(await M.canEncodeAudio('aac'))) {
        await loadTool('mediabunny-aac-encoder');
        window.MediabunnyAacEncoder.registerAacEncoder();
      }
      var secs = await input.computeDuration(), w = vt.displayWidth, h = vt.displayHeight;
      var attempt = async function (video) {
        var out = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
        /* tags: {} leaves out hidden details such as where the video was filmed */
        var c = await M.Conversion.init({ input: input, output: out, video: video, audio: { codec: 'aac' }, tags: {}, showWarnings: false });
        var lost = function (type) { return c.discardedTracks.some(function (d) { return d.track.type === type; }); };
        return { c: c, out: out, video: lost('video'), audio: lost('audio') };
      };
      var redo = { codec: 'avc', forceTranscode: true, bitrate: Math.round(Math.min(8e6, MAX * 0.85 * 8 / Math.max(1, secs) - 2e5)) };
      if (Math.max(w, h) > 1920) redo[w >= h ? 'width' : 'height'] = 1920;
      var again = big || vt.codec !== 'avc', a = await attempt(again ? redo : {}), risky = false;
      if (a.video && again && !big) { /* can't re-encode here: keep the picture as it is */
        if (isMp4) return { file: f, risky: true };
        again = false; risky = true; a = await attempt({});
      }
      if (a.video || !a.c.isValid) throw oops('This browser can\'t convert that video.' + EXPORT);
      if (a.audio) throw oops('This browser can\'t convert the sound in that video.' + EXPORT);
      if (job.stop) throw new Error('cancelled');
      job.cancel = function () { a.c.cancel(); };
      a.c.onProgress = function (p) { onProgress(Math.min(99, Math.floor(p * 100)), again); };
      await a.c.execute();
      var mp4 = new File([a.out.target.buffer], f.name.replace(/\.[^.]*$/, '') + '.mp4', { type: 'video/mp4' });
      if (mp4.size > MAX) throw oops('That video is still over 250 MB after converting. Export a shorter or smaller version and try again.');
      return { file: mp4, changed: true, risky: risky };
    } finally { if (input.dispose) input.dispose(); }
  }

  $('jnFile').addEventListener('change', function () {
    var f = this.files[0], input = this;
    file = null; meta = {}; $('jnPick').hidden = true; msg('');
    if (converting) { converting.stop = true; if (converting.cancel) converting.cancel(); converting = null; }
    if (!f) return;
    if (f.size > MAX_PICK) { input.value = ''; msg('That video is ' + mb(f.size) + '. The limit is 1 GB - export it at 1080p or 720p and try again.', true); return; }
    var job = converting = { stop: false };
    msg('Checking the video...');
    f.slice(0, 12).arrayBuffer().then(function (b) {
      var s = String.fromCharCode.apply(null, new Uint8Array(b));
      var isMp4 = s.slice(4, 8) === 'ftyp' && !/^(qt|3g)/.test(s.slice(8, 10));
      return toMp4(f, isMp4, job, function (p, slow) {
        if (!job.stop) msg('Converting your video so it plays everywhere... ' + p + '%. Keep this page open.' + (slow ? ' A long video can take a few minutes.' : ''));
      }).catch(function (e) {
        if (isMp4 && f.size <= MAX && !job.stop) return { file: f }; /* converting is a bonus for MP4s, never a blocker */
        throw e;
      });
    }).then(function (r) {
      if (job.stop) return;
      return inspect(r.file).then(function (m) {
        if (job.stop) return;
        converting = null; file = r.file; meta = m;
        $('jnPick').hidden = false;
        $('jnPickImg').hidden = !m.poster; if (m.poster) $('jnPickImg').src = m.poster;
        $('jnPickText').textContent = file.name + ' - ' + mb(file.size) + (m.duration ? ', ' + time(m.duration) : '');
        if (r.risky || !m.width) msg('You can send this one, but some phones may not play it. For the best result, export it as MP4 (H.264) and pick that instead.', true);
        else msg(r.changed ? 'Converted and ready to send.' : 'Ready to send.');
      });
    }).catch(function (e) {
      if (job.stop) return;
      converting = null; input.value = '';
      msg(e && e.plain ? e.message : 'That video couldn\'t be read here.' + EXPORT, true);
    });
  });

  function post(path, body) {
    return fetch(API + path, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) })
      .catch(function () { throw new Error('Connection problem. Check your internet and try again.'); })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.'); return d; }); });
  }
  function sendPart(job, n, blob, onProgress) {
    var tries = 0;
    return new Promise(function (ok, fail) {
      function again(why) {
        if (job.stop) return fail(new Error('cancelled'));
        if (++tries > 4) return fail(new Error(why || 'The connection dropped. Try again on a stronger connection.'));
        onProgress(0); setTimeout(go, 1500 * tries);
      }
      function go() {
        if (job.stop) return fail(new Error('cancelled'));
        var x = job.xhr = new XMLHttpRequest();
        x.open('POST', API + '/upload/part?id=' + job.id + '&n=' + n);
        x.setRequestHeader('X-MT-Token', token());
        x.setRequestHeader('Content-Type', 'application/octet-stream');
        x.timeout = 300000;
        x.upload.onprogress = function (e) { onProgress(e.loaded); };
        x.onload = function () {
          var d = {}; try { d = JSON.parse(x.responseText); } catch (e) {}
          if (x.status === 200 && d.part) return ok(d.part);
          if (x.status === 404) return fail(new Error(d.error || 'Upload not found. Start again.'));
          again(d.error);
        };
        x.onerror = x.ontimeout = function () { again(); };
        x.onabort = function () { fail(new Error('cancelled')); };
        x.send(blob);
      }
      go();
    });
  }

  function setBusy(on) {
    form.querySelectorAll('input, textarea, #jnSend').forEach(function (el) { el.disabled = on; });
    $('jnBar').hidden = !on; $('jnCancel').hidden = !on; $('jnCancel').disabled = false;
  }
  function progress(p) { $('jnFill').style.width = p + '%'; $('jnBar').setAttribute('aria-valuenow', p); $('jnPct').textContent = p < 100 ? 'Uploading ' + p + '%' : 'Finishing...'; }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (uploading) return;
    if (converting) return msg('Your video is still getting ready. Send it once it\'s done.', true);
    if (!file) return msg('Pick your video first.', true);
    if (!token()) return msg('Your browser is blocking site storage. Turn off private browsing, reload, and try again.', true);
    var f = file, m = meta, job = uploading = { stop: false }, lock = null;
    var info = { title: $('jnTitle').value, name: $('jnName').value, tag: $('jnTag').value, players: $('jnPlayers').value, caption: $('jnCaption').value,
      consent: $('jnOk').checked, size: f.size, duration: m.duration, width: m.width, height: m.height };
    setBusy(true); progress(0); msg('Keep this page open until the upload finishes.');
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; if (uploading !== job) l.release(); }, function () {});
    post('/upload/start', info).then(function (s) {
      job.id = s.id;
      var parts = [], n = 0;
      return (function next() {
        if (job.stop) throw new Error('cancelled');
        if (n >= s.parts) return parts;
        var from = n * s.partSize; n++;
        return sendPart(job, n, f.slice(from, Math.min(f.size, from + s.partSize)), function (sent) {
          progress(Math.min(99, Math.floor((from + sent) / f.size * 100)));
        }).then(function (p) { parts.push(p); return next(); });
      })();
    }).then(function (parts) {
      progress(100); $('jnCancel').disabled = true;
      return post('/upload/finish', { id: job.id, parts: parts, poster: m.poster || '' });
    }).then(function () {
      try { localStorage.setItem('jn-who', JSON.stringify({ name: info.name, tag: info.tag })); } catch (e2) {}
      form.reset(); file = null; meta = {}; $('jnPick').hidden = true; who();
      msg('Uploaded! Approval should take 24 hours at the most. Your video will show up here once it\'s approved.');
      loadMine();
    }).catch(function (err) {
      if (job.id) post('/upload/cancel', { id: job.id }).catch(function () {});
      if (err.message === 'cancelled') msg('Upload cancelled.'); else msg(err.message, true);
    }).then(function () { uploading = null; setBusy(false); if (lock) lock.release(); });
  });
  $('jnCancel').addEventListener('click', function () { if (uploading) { uploading.stop = true; if (uploading.xhr) uploading.xhr.abort(); } });
  window.addEventListener('beforeunload', function (e) { if (uploading) { e.preventDefault(); e.returnValue = ''; } });

  function who() { try { var w = JSON.parse(localStorage.getItem('jn-who') || 'null'); if (w) { $('jnName').value = w.name || ''; $('jnTag').value = w.tag || ''; } } catch (e) {} }
  function loadMine() {
    if (!token()) return;
    fetch(API + '/mine', { headers: headers() }).then(function (r) { return r.ok ? r.json() : { videos: [] }; }).then(function (d) {
      var label = { pending: 'Waiting for approval', approved: 'Live on this page', rejected: 'Not approved' };
      $('jnMine').innerHTML = d.videos && d.videos.length ? '<div class="jn-label">Your uploads</div>' + d.videos.map(function (v) {
        return '<div class="jn-mine"><span>' + esc(v.title) + '</span><span class="jn-st-' + esc(v.status) + '">' + (label[v.status] || '') + '</span></div>';
      }).join('') : '';
    }).catch(function () {});
  }

  who(); loadVideos(); loadMine();
})();
