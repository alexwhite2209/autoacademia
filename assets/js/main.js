/* ═══════════════════════════════════════════════════════════════════════
   Автошкола «АвтоАкадемия»
   Видео управляется скроллом и лежит фоном под всей страницей.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
'use strict';

/* Две версии фильма. Широкая для больших экранов и вертикальная для
   телефонов: кадр 16:9 в портретном окне обрезался бы почти до полосы,
   поэтому под телефон снят отдельный вертикальный монтаж, свой на каждую
   сцену. Он же втрое легче, что важно на мобильном интернете. */
var FILM_WIDE   = { url: 'assets/video/film.mp4',        bytes: 11024605, poster: 'assets/img/poster.jpg' };
var FILM_TALL   = { url: 'assets/video/film-mobile.mp4', bytes: 3103075,  poster: 'assets/img/poster-mobile.jpg' };
var TALL_Q      = '(max-width: 900px), (orientation: portrait) and (max-width: 1100px)';

var TALL_MQL    = matchMedia(TALL_Q);

function pickFilm() { return TALL_MQL.matches ? FILM_TALL : FILM_WIDE; }

var FILM       = pickFilm();
var VIDEO_URL   = FILM.url;
var VIDEO_BYTES = FILM.bytes;            /* запасная цифра, если сервер не отдаст размер */
var POSTER_URL  = FILM.poster;

var $  = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
var smoothstep = function (p, e0, e1) {
  var t = clamp((p - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/* Один и тот же «случай» на каждой загрузке. */
function rng(seed) {
  var s = seed >>> 0;
  return function () { return (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; };
}

var reduce = matchMedia('(prefers-reduced-motion: reduce)');

/* ═══ 1. ПРЕЛОАДЕР ═════════════════════════════════════════════════════
   Экран загрузки показывает настоящий прогресс, а не таймер: сайт
   выкачивает фильм и все картинки с роликами до того, как пустить
   посетителя листать. Дальше страница уже не подгружает ничего на ходу
   и не дёргается, что особенно важно на телефоне.

   Фильм весит больше всего, поэтому он занимает 72% шкалы, остальные
   файлы делят оставшиеся 28% поштучно. */
var filmBlobUrl = null;                  /* фильм, скачанный прелоадером */

(function loader() {
  var box = $('#loader');
  if (!box) return;
  var bar  = $('#loaderBar');
  var pct  = $('#loaderPct');
  var note = $('#loaderNote');
  var car  = $('#loaderCar');
  var path = $('#loaderPath');
  var len  = path && path.getTotalLength ? path.getTotalLength() : 0;

  var FILM_WEIGHT = 0.72;
  var HARD_STOP   = 45000;               /* дольше держать людей нельзя */

  var shown = 0, done = false, t0 = performance.now();
  var filmFrac = 0, othersDone = 0, othersTotal = 1;

  function progress() {
    var others = othersTotal ? othersDone / othersTotal : 1;
    return FILM_WEIGHT * filmFrac + (1 - FILM_WEIGHT) * others;
  }

  function finish() {
    if (done) return;
    done = true;
    if (bar) bar.style.width = '100%';
    if (pct) pct.textContent = '100%';
    box.classList.add('is-done');
    document.body.classList.remove('is-loading');
    setTimeout(function () { box.remove(); }, 1300);
    start();
  }

  /* Список всего, что нужно скачать заранее. Берём из самой страницы,
     чтобы список не разъезжался с вёрсткой. */
  function assetList() {
    var urls = [];
    function add(u) {
      if (!u) return;
      u = u.split('#')[0];
      if (!u || u.indexOf('data:') === 0 || u.indexOf('blob:') === 0) return;
      if (urls.indexOf(u) === -1) urls.push(u);
    }
    $$('img').forEach(function (i) { add(i.getAttribute('src')); });
    $$('.path__vid').forEach(function (v) { add(v.getAttribute('src')); add(v.getAttribute('poster')); });
    $$('image').forEach(function (i) { add(i.getAttribute('href')); });
    add(POSTER_URL);
    /* фоновая картинка карточек и страницы документов живёт в CSS */
    add('assets/img/docs-bg.jpg');
    return urls;
  }

  /* Ни один файл не имеет права держать экран загрузки: у каждого свой
     потолок ожидания. Вкладка, открытая в фоне, умеет подвешивать декод
     картинок насовсем, и без этого таймера сайт бы там не запустился. */
  function withCap(promise, ms) {
    return new Promise(function (res) {
      var t = setTimeout(res, ms);
      promise.then(function () { clearTimeout(t); res(); },
                   function () { clearTimeout(t); res(); });
    });
  }

  /* Картинки тянем через Image, а не fetch: так браузер не только скачает
     файл, но и раскодирует его, и потом покажет мгновенно. Остальное
     достаточно просто положить в кеш. */
  function pullOther(url) {
    var done = function () { othersDone++; };
    var job;
    if (/\.(jpe?g|png|webp|avif|gif)$/i.test(url)) {
      job = new Promise(function (res) {
        var im = new Image();
        im.onload = function () {
          if (!im.decode) return res();
          withCap(im.decode(), 4000).then(res);   /* декод не обязателен */
        };
        im.onerror = function () { res(); };
        im.src = url;
      });
    } else {
      job = fetch(url, { cache: 'force-cache' })
        .then(function (r) { return r.ok ? r.blob() : null; })
        .catch(function () { return null; });
    }
    return withCap(job, 15000).then(done);
  }

  /* Ролики карточек уже в кеше: просим браузер прогреть их буферы,
     чтобы наведение не ждало ни секунды. */
  function warmCardVideos() {
    $$('.path__vid').forEach(function (v) {
      try { v.preload = 'auto'; v.load(); } catch (e) {}
    });
  }

  /* Фильм тянем потоком, чтобы видеть настоящие байты. */
  function pullFilm() {
    if (reduce.matches) { filmFrac = 1; return Promise.resolve(); }
    var ctrl = new AbortController();
    var watchdog = setTimeout(function () { ctrl.abort(); }, 25000);
    return fetch(VIDEO_URL, { signal: ctrl.signal }).then(function (res) {
      if (!res.ok || !res.body) throw new Error('нет видео');
      var total = Number(res.headers.get('Content-Length')) || VIDEO_BYTES;
      var reader = res.body.getReader();
      var chunks = [], got = 0;
      return (function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          clearTimeout(watchdog);
          watchdog = setTimeout(function () { ctrl.abort(); }, 25000);
          chunks.push(r.value);
          got += r.value.length;
          filmFrac = Math.min(1, got / total);
          return pump();
        });
      })().then(function () {
        clearTimeout(watchdog);
        filmBlobUrl = URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
        filmFrac = 1;
      });
    }).catch(function () {
      clearTimeout(watchdog);
      filmFrac = 1;                      /* без фильма сайт всё равно полон */
    });
  }

  var others = assetList();
  othersTotal = others.length || 1;
  if (!others.length) othersDone = 1;

  Promise.all([pullFilm()].concat(others.map(pullOther)))
    .then(function () { warmCardVideos(); setTimeout(finish, 260); });

  setTimeout(finish, HARD_STOP);

  function frame(now) {
    if (done) return;
    var elapsed = now - t0;
    shown += (progress() - shown) * 0.12;
    if (bar) bar.style.width = (shown * 100).toFixed(1) + '%';
    if (pct) pct.textContent = Math.round(shown * 100) + '%';
    if (note && elapsed > 9000 && shown < 0.9) note.textContent = 'Скачиваем видео, чтобы не тормозило';

    if (car && len) {
      var t = (elapsed / 2000) % 1;
      var p2 = path.getPointAtLength(t * len);
      var sc = 1 - t * 0.76;
      car.setAttribute('transform', 'translate(' + p2.x + ',' + p2.y + ') scale(' + sc.toFixed(3) + ')');
      car.style.opacity = t < 0.06 ? (t / 0.06).toFixed(2) : t > 0.86 ? ((1 - t) / 0.14).toFixed(2) : '1';
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

/* ═══ 2. ДРОБЛЕНИЕ ЗАГОЛОВКОВ ══════════════════════════════════════════ */
function splitText(el) {
  if (el.dataset.done) return;
  el.dataset.done = '1';
  var mode = el.dataset.split;
  var rand = rng(el.textContent.length * 7919 + 17);
  var spread = parseFloat(el.dataset.spread || '0.5');

  var sr = document.createElement('span');
  sr.className = 'sr';
  sr.textContent = el.textContent;

  var frag = document.createDocumentFragment();
  var nodes = Array.prototype.slice.call(el.childNodes);
  var words = [];

  function pushWords(text, em) {
    text.split(/(\s+)/).forEach(function (chunk) {
      if (!chunk) return;
      if (/^\s+$/.test(chunk)) { frag.appendChild(document.createTextNode(chunk)); return; }
      var w = document.createElement('span');
      w.className = 'w' + (em ? ' em' : '');
      if (mode === 'char') {
        chunk.split('').forEach(function (ch) {
          var c = document.createElement('span');
          c.className = 'c';
          c.textContent = ch;
          w.appendChild(c);
        });
      } else {
        w.textContent = chunk;
      }
      frag.appendChild(w);
      words.push(w);
    });
  }

  nodes.forEach(function (n) {
    if (n.nodeType === 3) pushWords(n.textContent, false);
    else if (n.nodeName === 'EM' || n.nodeName === 'B') {
      var holder = document.createElement('em');
      holder.className = 'em-line';
      var before = frag.childNodes.length;
      pushWords(n.textContent, true);
      while (frag.childNodes.length > before) holder.appendChild(frag.childNodes[before]);
      frag.appendChild(holder);
    } else pushWords(n.textContent, false);
  });

  var total = words.length || 1;
  words.forEach(function (w, i) {
    w.style.setProperty('--th', ((i / total) * spread + rand() * 0.05).toFixed(3));
    if (mode === 'char') {
      $$('.c', w).forEach(function (c, j) {
        c.style.setProperty('--th', ((i / total) * spread + j * 0.012 + rand() * 0.04).toFixed(3));
        c.style.setProperty('--jx', ((rand() - 0.5) * 34).toFixed(1) + 'px');
        c.style.setProperty('--jy', ((j % 2 ? 1 : -1) * (10 + rand() * 24)).toFixed(1) + 'px');
      });
    }
  });

  el.textContent = '';
  el.appendChild(sr);
  var vis = document.createElement('span');
  vis.setAttribute('aria-hidden', 'true');
  vis.appendChild(frag);
  el.appendChild(vis);
  el.classList.add('split');
  if (mode === 'char') el.classList.add('split--char');
  if (el.classList.contains('hero__h')) el.classList.add('split--depth');
  /* Заголовки бэндов ведёт скролл-фильм через --k на .band__box.
     Заголовки обычных секций бэнда над собой не имеют, поэтому их
     собирает наблюдатель появления, ступени живут в CSS. */
  if (!el.closest('[data-band]')) el.classList.add('split--rise');
}
$$('[data-split]').forEach(splitText);

/* ═══ 3. ФИЛЬМ ═════════════════════════════════════════════════════════ */
var film    = $('#film');
var video   = $('#filmVideo');
var poster  = $('#filmPoster');
var scrimEl = $('#filmScrim');
var ringwrap= $('#ringwrap');
var ring    = ringwrap ? $('circle', ringwrap) : null;

var acts  = [];
var bands = [];
var scrubOn = false, videoReady = false, mediaStarted = false;
var target = 0, shown = 0, rafId = null, lastTick = 0;

function measure() {
  acts = $$('.act').map(function (el) {
    var r = el.getBoundingClientRect();
    return { el: el, top: r.top + window.scrollY, h: el.offsetHeight || 1, scene: +el.dataset.scene };
  });
  bands = $$('[data-band]').map(function (el) {
    var r = el.getBoundingClientRect();
    return {
      el: el,
      box: $('.band__box', el),
      top: r.top + window.scrollY,
      h: el.offsetHeight || 1,
      first: el.classList.contains('band--first'),
      ch: +(el.dataset.ch || 0),
      o: -1, k: -1
    };
  });
}

/* Границы сцен в долях фильма. Первые четыре по 6,04 секунды, финальная
   10,05, поэтому делить фильм поровну нельзя. Числа пересчитать, если
   поменяется состав film.mp4. */
var SCENE_EDGES = [0, 0.176399, 0.352798, 0.529197, 0.705596, 1];
var curScene = 0;

/* Позиция в фильме: у каждого акта своя сцена, границы сцен падают ровно
   между секциями, поэтому нужный кусок футажа всегда под нужным текстом. */
function filmProgress() {
  if (!acts.length) return 0;
  var y = window.scrollY + window.innerHeight * 0.5;
  var n = acts.length;
  var first = acts[0], last = acts[n - 1];
  if (y <= first.top) { curScene = 0; return 0; }
  if (y >= last.top + last.h) { curScene = n - 1; return 1; }
  for (var i = 0; i < n; i++) {
    var a = acts[i];
    if (y >= a.top && y <= a.top + a.h) {
      curScene = a.scene;
      var e0 = SCENE_EDGES[a.scene], e1 = SCENE_EDGES[a.scene + 1];
      return e0 + clamp((y - a.top) / a.h, 0, 1) * (e1 - e0);
    }
  }
  return clamp((y - first.top) / Math.max(1, last.top + last.h - first.top), 0, 1);
}

/* ── Гейт сиков: никогда не пишем currentTime поверх летящего сика ──── */
var seekBusy = false, pendingTime = null;
function requestSeek(t) {
  if (!video || !video.duration || !isFinite(t)) return;
  if (seekBusy) { pendingTime = t; return; }
  seekBusy = true;
  try { video.currentTime = t; } catch (e) { seekBusy = false; }
}
if (video) {
  video.addEventListener('seeked', function () {
    seekBusy = false;
    if (pendingTime !== null) { var t = pendingTime; pendingTime = null; requestSeek(t); }
  });
  video.addEventListener('error', function () { seekBusy = false; pendingTime = null; failVideo(); });
}

/* ── Плавное движение к цели, независимое от частоты кадров ─────────── */
function tick(now) {
  var dt = Math.min(100, now - (lastTick || now));
  lastTick = now;
  var k = 0.16;
  shown += (target - shown) * (1 - Math.pow(1 - k, dt / 16.667));
  if (Math.abs(target - shown) < 0.0004) { shown = target; rafId = null; lastTick = 0; }
  else rafId = requestAnimationFrame(tick);
  if (videoReady && video.duration) requestSeek(shown * video.duration);
}

function onScroll() {
  target = filmProgress();
  if (rafId === null && scrubOn) rafId = requestAnimationFrame(tick);
  paintBands();
  paintChrome();
}

/* ── Загрузка видео в память, чтобы перемотка работала на любом хостинге ── */
function initMediaOnce() {
  if (mediaStarted) return;
  mediaStarted = true;
  poster.style.backgroundImage = "url('" + POSTER_URL + "')";
  var started = false;
  function go() { if (!started) { started = true; loadBlob().catch(failVideo); } }
  var img = new Image();
  img.onload = function () { film.classList.add('poster-ready'); go(); };
  img.onerror = function () { film.classList.add('poster-ready'); go(); };
  img.src = POSTER_URL;
  setTimeout(go, 4000);
}

/* Телефон повернули, и подходящей стала другая версия фильма: сбрасываем
   загруженную и берём нужную. Пока новая качается, на экране постер. */
function swapFilmIfNeeded() {
  var want = pickFilm();
  if (want === FILM) return;
  FILM = want;
  VIDEO_URL = FILM.url;
  VIDEO_BYTES = FILM.bytes;
  POSTER_URL = FILM.poster;

  videoReady = false;
  mediaStarted = false;
  seekBusy = false;
  pendingTime = null;
  film.classList.remove('video-ready', 'video-failed', 'poster-ready');
  try {
    if (video.src && video.src.indexOf('blob:') === 0) URL.revokeObjectURL(video.src);
  } catch (e) {}
  filmBlobUrl = null;                    /* скачан другой размер, этот не подходит */
  video.removeAttribute('src');
  video.load();
  if (scrubOn) initMediaOnce();
}
TALL_MQL.addEventListener('change', function () {
  if (film && video && poster) swapFilmIfNeeded();
});

function loadBlob() {
  /* Обычный случай: фильм уже скачан экраном загрузки, берём готовое. */
  if (filmBlobUrl) {
    video.src = filmBlobUrl;
    video.load();
    video.addEventListener('canplay', function () {
      videoReady = true;
      film.classList.add('video-ready');
      if (ringwrap) ringwrap.classList.remove('is-on');
      requestSeek(filmProgress() * video.duration);
    }, { once: true });
    return Promise.resolve();
  }

  if (ringwrap) ringwrap.classList.add('is-on');
  var ctrl = new AbortController();
  var watchdog = setTimeout(function () { ctrl.abort(); }, 20000);

  return fetch(VIDEO_URL, { signal: ctrl.signal }).then(function (res) {
    if (!res.ok || !res.body) throw new Error('нет видео');
    var total = Number(res.headers.get('Content-Length')) || VIDEO_BYTES;
    var reader = res.body.getReader();
    var chunks = [], got = 0, lastRing = 0;
    return (function pump() {
      return reader.read().then(function (r) {
        if (r.done) return;
        clearTimeout(watchdog);
        watchdog = setTimeout(function () { ctrl.abort(); }, 20000);
        chunks.push(r.value);
        got += r.value.length;
        var frac = Math.min(1, got / total);
        var now = performance.now();
        if (ring && (now - lastRing > 100 || frac === 1)) {
          lastRing = now;
          ring.style.setProperty('--ld', Math.round(126 * (1 - frac)));
        }
        return pump();
      });
    })().then(function () {
      clearTimeout(watchdog);
      if (ring) ring.style.setProperty('--ld', 0);
      video.src = URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
      video.load();
      video.addEventListener('canplay', function () {
        videoReady = true;
        film.classList.add('video-ready');
        if (ringwrap) ringwrap.classList.remove('is-on');
        requestSeek(filmProgress() * video.duration);
      }, { once: true });
    });
  });
}

function failVideo() {
  film.classList.add('video-failed');
  if (ringwrap) ringwrap.classList.remove('is-on');
}

/* ── Пять условий статичного фона, слово в слово как в CSS ──────────── */
/* Единственное условие статичного фона: посетитель сам попросил меньше
   движения. Телефоны фильм тоже крутят, только свой, вертикальный. */
var GATES = [
  '(prefers-reduced-motion: reduce)'
];
var MQLS = GATES.map(function (q) { return matchMedia(q); });

function enableScrub() {
  if (scrubOn) return;
  scrubOn = true;
  initMediaOnce();
  window.addEventListener('scroll', onScroll, { passive: true });
  bands.forEach(function (b) { b.o = -1; b.k = -1; });
  onScroll();
}
function disableScrub() {
  if (!scrubOn) return;
  scrubOn = false;
  window.removeEventListener('scroll', onScroll);
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}
function applyFilmMode() {
  if (MQLS.some(function (m) { return m.matches; })) {
    disableScrub();
    if (!mediaStarted) {                        /* фон всё равно нужен: ставим постер */
      mediaStarted = true;
      poster.style.backgroundImage = "url('" + POSTER_URL + "')";
      film.classList.add('poster-ready');
    }
    window.addEventListener('scroll', paintStatic, { passive: true });
    paintStatic();
  } else {
    window.removeEventListener('scroll', paintStatic);
    enableScrub();
  }
}
function paintStatic() { paintBands(); paintChrome(); }
MQLS.forEach(function (m) { m.addEventListener('change', applyFilmMode); });

/* ═══ 4. БЭНДЫ: текст поверх видео ═════════════════════════════════════ */
var loadK = 0;
function paintBands() {
  var vh = window.innerHeight;
  for (var i = 0; i < bands.length; i++) {
    var b = bands[i];
    var travel = Math.max(1, b.h - vh);
    var q = clamp((window.scrollY - b.top) / travel, 0, 1);

    var o = b.first ? 1 : smoothstep(q, 0, 0.16);
    o *= 1 - smoothstep(q, 0.84, 1);

    var k = clamp(q / 0.18, 0, 1);
    if (b.first) k = Math.max(k, loadK);

    if (Math.abs(o - b.o) > 0.004) { b.o = o; b.box.style.setProperty('--o', o.toFixed(3)); }
    if (Math.abs(k - b.k) > 0.008) { b.k = k; b.box.style.setProperty('--k', k.toFixed(3)); }
  }
}
/* Первый экран собирается один раз на загрузке и дальше держится собранным.
   Ступени и длительности живут в CSS, поэтому уход вкладки в фон,
   где requestAnimationFrame засыпает, ничего не ломает. */
function lightFirstBand() {
  loadK = 1;
  document.body.classList.add('lit');
  paintBands();
}

/* ═══ 5. СЧЁТЧИК ГЛАВ, ШАПКА, СКРИМ, НИЖНЯЯ ПАНЕЛЬ ═════════════════════ */
var nav = $('#nav'), hud = $('#hud'), hudRail = $('#hudRail'), dock = $('.dock');
var hudItems = hud ? $$('li', hud) : [];
var lastScene = -1, lastStuck = null, lastDock = null, lastScrim = -1;

function paintChrome() {
  if (!nav) return;
  var y = window.scrollY;

  var stuck = y > 60;
  if (stuck !== lastStuck) { lastStuck = stuck; nav.classList.toggle('is-stuck', stuck); }

  var showDock = y > window.innerHeight * 0.8;
  if (showDock !== lastDock) { lastDock = showDock; if (dock) dock.classList.toggle('is-on', showDock); }

  var p = filmProgress();
  var scene = curScene;
  var inActs = acts.length && y > acts[0].top + 40;
  if (hud) hud.classList.toggle('is-on', !!inActs);
  if (scene !== lastScene) {
    lastScene = scene;
    hudItems.forEach(function (li, i) {
      li.classList.toggle('is-now', i === scene);
      li.classList.toggle('is-past', i < scene);
    });
  }
  if (hudRail) hudRail.style.height = (p * 100).toFixed(1) + '%';

  /* Скрим темнеет там, где поверх видео идёт плотный контент. */
  var over = 0.62;
  var secs = $$('.sec');
  for (var i = 0; i < secs.length; i++) {
    var r = secs[i].getBoundingClientRect();
    if (r.top < window.innerHeight * 0.72 && r.bottom > window.innerHeight * 0.28) { over = 1; break; }
  }
  if (scrimEl && Math.abs(over - lastScrim) > 0.02) { lastScrim = over; scrimEl.style.setProperty('--sc', over); }
}

/* ═══ 6. ПОЯВЛЕНИЕ СЕКЦИЙ ══════════════════════════════════════════════ */
$$('.head, .lede, .ride, .prices, .money, .bento, .branches, .faq, .final__left, .form, .rail')
  .forEach(function (el) { el.setAttribute('data-rise', ''); });

var io = new IntersectionObserver(function (entries) {
  entries.forEach(function (e) {
    if (!e.isIntersecting) return;
    e.target.classList.add('in');
    var heads = e.target.matches('[data-split]') ? [e.target] : $$('[data-split]', e.target);
    heads.forEach(function (h) { h.style.setProperty('--k', '1'); });
    var sec = e.target.closest('.sec');
    if (sec && !sec.classList.contains('in')) {
      sec.classList.add('in');
      setTimeout(function () { sec.classList.add('in-done'); }, 1400);
    }
    io.unobserve(e.target);
  });
}, { rootMargin: '0px 0px -12% 0px', threshold: 0.14 });
$$('[data-rise]').forEach(function (el) { io.observe(el); });

/* ═══ 7. ШАПКА И МЕНЮ ══════════════════════════════════════════════════ */
(function menu() {
  var burger = $('#burger'), panel = $('#menu');
  if (!burger || !panel) return;
  function set(open) {
    burger.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    document.body.style.overflow = open ? 'hidden' : '';
  }
  burger.addEventListener('click', function () { set(burger.getAttribute('aria-expanded') !== 'true'); });
  $$('a,button', panel).forEach(function (a) { a.addEventListener('click', function () { set(false); }); });
  addEventListener('keydown', function (e) { if (e.key === 'Escape') set(false); });
})();

/* ═══ 8. КАРТОЧКИ КАТЕГОРИЙ ════════════════════════════════════════════ */
(function paths() {
  var list = $$('.path');
  if (!list.length) return;
  var coarse = matchMedia('(pointer: coarse)').matches;
  /* Ролик грузится только когда карточку открыли, и останавливается,
     когда её закрыли. Четыре видео разом никто не качает. */
  function open(card) {
    list.forEach(function (c) {
      var on = c === card;
      c.classList.toggle('is-open', on);
      var v = $('.path__vid', c);
      if (!v) return;
      if (on) {
        if (!v.getAttribute('src') && v.dataset.src) v.setAttribute('src', v.dataset.src);
        var pr = v.play();
        if (pr && pr.catch) pr.catch(function () {});
      } else {
        v.pause();
        try { v.currentTime = 0; } catch (e) {}
      }
    });
  }
  /* Ролик первой карточки заводим, когда блок доехал до экрана,
     а не на загрузке страницы: незачем качать его заранее. */
  var wrap = $('#paths');
  if (wrap && 'IntersectionObserver' in window) {
    var pio = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        pio.disconnect();
        var cur = list.filter(function (c) { return c.classList.contains('is-open'); })[0] || list[0];
        open(cur);
      });
    }, { threshold: 0.25 });
    pio.observe(wrap);
  }

  list.forEach(function (card) {
    if (!coarse) card.addEventListener('mouseenter', function () { open(card); });
    card.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      open(card);
    });
    card.addEventListener('focusin', function () { open(card); });
  });
})();

/* ═══ 9. ИНТЕРАКТИВ: ПРОЕДЬ МАРШРУТ ════════════════════════════════════ */
(function ride() {
  var box = $('#ride'), btn = $('#rideBtn'), car = $('#rideCar'),
      prize = $('#ridePrize'), steps = $$('#rideSteps li');
  if (!box || !btn) return;

  var HOLD = 3400, p = 0, holding = false, raf = null, last = 0, done = false, lit = -1;

  function span() {
    var track = $('.ride__track', box);
    if (!track || !car) return;
    car.style.setProperty('--span', Math.max(0, track.clientWidth - car.offsetWidth - 18) + 'px');
  }
  span();
  addEventListener('resize', span);

  function paint() {
    car.style.setProperty('--p', p.toFixed(4));
    btn.style.setProperty('--p', p.toFixed(4));
    btn.dataset.lit = p > 0.52 ? '1' : '0';
    var n = clamp(Math.floor(p * steps.length + 0.0001), 0, steps.length);
    if (n !== lit) {
      lit = n;
      steps.forEach(function (s, i) { s.classList.toggle('is-lit', i < n); });
    }
    if (p >= 1 && !done) {
      done = true;
      box.classList.add('is-done');
      prize.hidden = false;
      btn.querySelector('.ride__btnlabel').textContent = 'Маршрут пройден';
    }
  }

  function loop(now) {
    var dt = Math.min(60, now - (last || now));
    last = now;
    p += holding ? dt / HOLD : -dt / (HOLD * 0.8);
    p = clamp(p, 0, 1);
    paint();
    if ((holding && p < 1) || (!holding && p > 0)) raf = requestAnimationFrame(loop);
    else { raf = null; last = 0; }
  }
  function begin(e) {
    if (done) return;
    e.preventDefault();
    holding = true;
    if (raf === null) raf = requestAnimationFrame(loop);
  }
  function end() { holding = false; if (raf === null && p > 0) raf = requestAnimationFrame(loop); }

  btn.addEventListener('pointerdown', begin);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  btn.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') begin(e); });
  btn.addEventListener('keyup', end);

  function finishNow() {
    p = 1; holding = false;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    paint();
  }
  box._finish = finishNow;
  if (reduce.matches) finishNow();
})();

/* ═══ 10. ЛЕНТА АВТОПАРКА ══════════════════════════════════════════════ */
(function fleet() {
  var rail = $('#fleetRail');
  if (!rail) return;
  var prev = $('#fleetPrev'), next = $('#fleetNext');
  var step = function () { var c = $('.car', rail); return c ? c.offsetWidth + 20 : 320; };
  if (prev) prev.addEventListener('click', function () { rail.scrollBy({ left: -step() * 2, behavior: 'smooth' }); });
  if (next) next.addEventListener('click', function () { rail.scrollBy({ left: step() * 2, behavior: 'smooth' }); });

  var down = false, x0 = 0, s0 = 0;
  rail.addEventListener('pointerdown', function (e) {
    down = true; x0 = e.clientX; s0 = rail.scrollLeft; rail.classList.add('is-drag');
  });
  addEventListener('pointermove', function (e) {
    if (!down) return;
    rail.scrollLeft = s0 - (e.clientX - x0);
  });
  addEventListener('pointerup', function () { down = false; rail.classList.remove('is-drag'); });
})();

/* ═══ 11. КАРТА ФИЛИАЛОВ ═══════════════════════════════════════════════ */
(function branches() {
  var list = $$('#branchList .branch'), pins = $('#mapPins');
  if (!list.length || !pins) return;
  var NS = 'http://www.w3.org/2000/svg';

  list.forEach(function (li, i) {
    var xy = (li.dataset.pin || '0,0').split(',');
    var g = document.createElementNS(NS, 'g');
    var halo = document.createElementNS(NS, 'circle');
    halo.setAttribute('class', 'halo'); halo.setAttribute('cx', xy[0]); halo.setAttribute('cy', xy[1]); halo.setAttribute('r', '30');
    var ring = document.createElementNS(NS, 'circle');
    ring.setAttribute('class', 'ring'); ring.setAttribute('cx', xy[0]); ring.setAttribute('cy', xy[1]); ring.setAttribute('r', '10');
    var dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('class', 'dot'); dot.setAttribute('cx', xy[0]); dot.setAttribute('cy', xy[1]); dot.setAttribute('r', '6');
    g.appendChild(halo); g.appendChild(ring); g.appendChild(dot);
    g.style.cursor = 'pointer';
    if (i === 0) g.classList.add('is-active');
    g.addEventListener('click', function () { pick(i); li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    pins.appendChild(g);
  });

  var groups = $$('g', pins);
  function pick(i) {
    list.forEach(function (l, j) { l.classList.toggle('is-active', j === i); });
    groups.forEach(function (g, j) { g.classList.toggle('is-active', j === i); });
  }
  list.forEach(function (li, i) {
    li.addEventListener('mouseenter', function () { pick(i); });
    li.addEventListener('click', function (e) { if (!e.target.closest('a')) pick(i); });
  });
})();

/* ═══ 12. ВОПРОСЫ ══════════════════════════════════════════════════════ */
$$('.qa').forEach(function (d) {
  var sum = $('summary', d), body = $('.qa__b', d);
  if (!sum || !body) return;
  var timer = null;

  /* Высоту снимаем и по transitionend, и по таймеру. Событие может не
     прийти, если вкладку увели в фон, а ответ обязан остаться читаемым. */
  function settle(after) {
    var done = false;
    function fin() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      body.removeEventListener('transitionend', fin);
      body.style.height = '';
      if (after) after();
    }
    body.addEventListener('transitionend', fin);
    timer = setTimeout(fin, 700);
  }

  sum.addEventListener('click', function (e) {
    if (reduce.matches) return;
    e.preventDefault();
    clearTimeout(timer);
    if (d.open) {
      body.style.height = body.scrollHeight + 'px';
      requestAnimationFrame(function () { body.style.height = '0px'; });
      settle(function () { d.open = false; });
    } else {
      d.open = true;
      var h = body.scrollHeight;
      body.style.height = '0px';
      requestAnimationFrame(function () { body.style.height = h + 'px'; });
      settle(null);
    }
  });
});

/* ═══ 13. ФОРМЫ ════════════════════════════════════════════════════════ */
/* Сайт статичный, сервера нет. Заявка уходит через mailto: браузер
   открывает почтовый клиент посетителя с готовым письмом на адрес
   автошколы, тот же, что указан в подвале. Отправляет сам посетитель. */
var LEAD_EMAIL = 'autoacademiya@yandex.ru';

function wireForm(form, okEl) {
  if (!form) return;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var bad = false;
    $$('input[required]', form).forEach(function (inp) {
      var wrap = inp.closest('.field') || inp.closest('.check');
      var ok = inp.type === 'checkbox' ? inp.checked : inp.value.trim().length > 1;
      if (inp.type === 'tel') ok = (inp.value.replace(/\D/g, '').length >= 10);
      if (wrap) wrap.classList.toggle('is-bad', !ok);
      if (!ok && !bad) { bad = true; inp.focus(); }
    });
    if (bad) return;

    var name = form.querySelector('[name="name"]');
    var phone = form.querySelector('[name="phone"]');
    var category = form.querySelector('[name="category"]');
    var branch = form.querySelector('[name="branch"]');
    var lines = [
      'Имя: ' + (name ? name.value.trim() : ''),
      'Телефон: ' + (phone ? phone.value.trim() : ''),
      'Категория: ' + (category ? category.value : 'не указана')
    ];
    if (branch) lines.push('Филиал: ' + branch.value);
    var subject = 'Заявка на обучение с сайта АвтоАкадемии';
    var mailto = 'mailto:' + LEAD_EMAIL
      + '?subject=' + encodeURIComponent(subject)
      + '&body=' + encodeURIComponent(lines.join('\n'));
    window.location.href = mailto;

    okEl.hidden = false;
    form.querySelector('button[type="submit"]').disabled = true;
  });
  $$('input', form).forEach(function (inp) {
    inp.addEventListener('input', function () {
      var wrap = inp.closest('.field') || inp.closest('.check');
      if (wrap) wrap.classList.remove('is-bad');
    });
  });
}
wireForm($('#form'), $('#formOk'));
wireForm($('#modalForm'), $('#modalOk'));

/* ═══ 14. МОДАЛЬНОЕ ОКНО ═══════════════════════════════════════════════ */
(function modal() {
  var box = $('#modal'), head = $('#modalH'), cat = $('#modalCat');
  if (!box) return;
  var opener = null;

  function open(btn) {
    opener = btn || null;
    box.hidden = false;
    document.body.style.overflow = 'hidden';
    if (btn && btn.dataset.mode === 'consult') head.textContent = 'Получить консультацию';
    else if (btn && btn.dataset.mode === 'branch') head.textContent = 'Подобрать филиал';
    else head.textContent = 'Записаться на обучение';
    if (btn && btn.dataset.cat && cat) {
      $$('option', cat).forEach(function (o) { if (o.textContent.indexOf(btn.dataset.cat) === 0) o.selected = true; });
    }
    var f = $('input', box); if (f) setTimeout(function () { f.focus(); }, 60);
  }
  function close() {
    box.hidden = true;
    document.body.style.overflow = '';
    if (opener) opener.focus();
  }
  document.addEventListener('click', function (e) {
    var o = e.target.closest('.js-open');
    if (o) { open(o); return; }
    if (e.target.closest('[data-close]')) close();
  });
  addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !box.hidden) close();
    if (e.key !== 'Tab' || box.hidden) return;
    var f = $$('button,input,select,a[href]', box).filter(function (n) { return n.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
})();

/* ═══ 15. МЕЛОЧИ ═══════════════════════════════════════════════════════ */
var y = $('#year'); if (y) y.textContent = String(new Date().getFullYear());

document.addEventListener('visibilitychange', function () {
  document.body.classList.toggle('paused', document.hidden);
});

/* Плавный переход по якорям, с учётом высоты шапки. */
document.addEventListener('click', function (e) {
  var a = e.target.closest('a[href^="#"]');
  if (!a) return;
  var id = a.getAttribute('href');
  if (id.length < 2) return;
  var t = document.querySelector(id);
  if (!t) return;
  e.preventDefault();
  var top = t.getBoundingClientRect().top + window.scrollY - 78;
  window.scrollTo({ top: top, behavior: reduce.matches ? 'auto' : 'smooth' });
});

/* ═══ 16. REDUCED MOTION В ОБЕ СТОРОНЫ ═════════════════════════════════ */
function pinFinalStates() {
  disableScrub();
  bands.forEach(function (b) {
    b.o = -1; b.k = -1;
    b.box.style.setProperty('--o', 1);
    b.box.style.setProperty('--k', 1);
  });
  $$('[data-rise]').forEach(function (el) { el.classList.add('in'); });
  $$('.split--rise').forEach(function (el) { el.style.setProperty('--k', '1'); });
  $$('.sec').forEach(function (s) { s.classList.add('in', 'in-done'); });
  var r = $('#ride'); if (r && r._finish) r._finish();
}
function unpinFinalStates() {
  bands.forEach(function (b) {
    b.o = -1; b.k = -1;
    b.box.style.removeProperty('--o');
    b.box.style.removeProperty('--k');
  });
}
reduce.addEventListener('change', function (e) {
  if (e.matches) pinFinalStates();
  else { unpinFinalStates(); if (film && video && poster) applyFilmMode(); }
});

/* ═══ 17. СТАРТ ════════════════════════════════════════════════════════ */
var started = false;
function start() {
  if (started) return;
  started = true;
  measure();
  if (film && video && poster) applyFilmMode();   /* на странице документов фильма нет */
  paintBands();
  paintChrome();
  setTimeout(lightFirstBand, 90);
  if (reduce.matches) pinFinalStates();
}

var reTimer = null;
addEventListener('resize', function () {
  clearTimeout(reTimer);
  reTimer = setTimeout(function () {
    measure(); paintBands(); paintChrome();
    /* Резервный пересчёт гейта помимо matchMedia: если первый разбор
       страницы застал окно нулевого или чужого размера (скрытая вкладка,
       ранний рендер), одни только слушатели matchMedia могут не
       переизмерить условия. Обычный resize подстраховывает и это. */
    if (film && video && poster) applyFilmMode();
  }, 160);
});
addEventListener('load', function () { measure(); paintBands(); paintChrome(); });

/* Страницу запускает экран загрузки, когда всё скачано. Здесь только
   подстраховка для страниц без него (например, документов), иначе сайт
   стартовал бы раньше времени и качал фильм второй раз. */
if (!document.getElementById('loader')) {
  if (document.readyState === 'complete') start();
  addEventListener('load', start);
  setTimeout(start, 3000);
}

})();
