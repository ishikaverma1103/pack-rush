/* Crowded City - grow the biggest crowd in the city.
 * Plain HTML5 canvas + JavaScript. No server needed, so it deploys as a static site (Vercel, GitHub Pages...). */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- settings */
  var CELL = 360, ROAD = 140, GRID = 12, SIZE = CELL * GRID;     // 12 x 12 city blocks, 4320 px square
  var MATCH_SECONDS = 120, BOTS = 10, NEUTRALS = 380, MAXDRAW = 450;
  var NAMES = ['Rahul', 'Mira', 'Zed', 'Nova', 'Kabir', 'Luna', 'Arjun', 'Tara', 'Ghost', 'Pixel', 'Rocky', 'Sana', 'Vik', 'Dia'];
  var COLORS = ['#ff5d5d', '#4da3ff', '#58d68d', '#c77dff', '#ff9f43', '#2ee6d6', '#ff6fb5', '#b8e04a', '#8d9bff', '#ffd23f'];
  var PLAYER_COLOR = '#ffc533';
  var BLDG = ['#7d8fa6', '#a58d7d', '#8aa18a', '#9b86a8', '#a39a7a', '#7a9aa3'];

  var $ = function (id) { return document.getElementById(id); };
  var cv = $('c'), cx = cv.getContext('2d');
  var mini = $('mini'), mx = mini.getContext('2d');
  var W = 0, H = 0, DPR = 1;

  /* ---------------------------------------------------------------- helpers */
  var rand = function (a, b) { return a + Math.random() * (b - a); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var radius = function (n) { return 8 + 5.6 * Math.sqrt(n); };      // body radius of a crowd of n people
  function hash(i, j) { var h = (i * 374761393 + j * 668265263) ^ 0x5bd1e995; h = (h ^ (h >>> 13)) * 1274126177; return (h ^ (h >>> 16)) >>> 0; }

  /* ---------------------------------------------------------------- city map */
  var blocks = [];                                                   // blocks[j*GRID+i] = {x,y,w,h,park,col,roof,det}
  (function buildCity() {
    for (var j = 0; j < GRID; j++) for (var i = 0; i < GRID; i++) {
      var h = hash(i, j), mid = (i === 5 || i === 6) && (j === 5 || j === 6);
      blocks.push({
        x: i * CELL + ROAD / 2, y: j * CELL + ROAD / 2, w: CELL - ROAD, h: CELL - ROAD,
        park: mid || h % 100 < 13, col: BLDG[h % BLDG.length], det: (h >>> 8) % 4
      });
    }
  })();

  function blockAt(x, y) {
    var i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= GRID || j >= GRID) return null;
    var b = blocks[j * GRID + i];
    return b.park ? null : b;
  }
  /* is the circle (x,y,r) inside a building? */
  function hitsBuilding(x, y, r) {
    var b = blockAt(x, y);
    if (!b) return false;
    return x > b.x - r && x < b.x + b.w + r && y > b.y - r && y < b.y + b.h + r;
  }
  /* push a moving circle out of the building it overlaps */
  function resolve(o, r) {
    var b = blockAt(o.x, o.y);
    if (b) {
      var cxp = clamp(o.x, b.x, b.x + b.w), cyp = clamp(o.y, b.y, b.y + b.h);
      var dx = o.x - cxp, dy = o.y - cyp, d2 = dx * dx + dy * dy;
      if (d2 < r * r) {
        if (d2 > 0.0001) { var d = Math.sqrt(d2); o.x = cxp + dx / d * r; o.y = cyp + dy / d * r; }
        else {                                                         // centre is inside: leave by the nearest side
          var l = o.x - b.x, rr = b.x + b.w - o.x, t = o.y - b.y, bt = b.y + b.h - o.y, m = Math.min(l, rr, t, bt);
          if (m === l) o.x = b.x - r; else if (m === rr) o.x = b.x + b.w + r; else if (m === t) o.y = b.y - r; else o.y = b.y + b.h + r;
        }
        return true;
      }
    }
    o.x = clamp(o.x, r, SIZE - r); o.y = clamp(o.y, r, SIZE - r);
    return false;
  }
  function roadSpot() {                                              // a random point on a street
    var along = rand(40, SIZE - 40), line = Math.floor(rand(0, GRID + 1)) * CELL + rand(-48, 48);
    line = clamp(line, 30, SIZE - 30);
    return Math.random() < 0.5 ? { x: line, y: along } : { x: along, y: line };
  }

  /* ---------------------------------------------------------------- game state */
  var state = 'menu';                                                // menu | play | over
  var crowds = [], neutrals = [], flies = [], player = null, camTarget = null;
  var timeLeft = MATCH_SECONDS, clock = 0, hudTimer = 0, toastT = 0, lastBlip = 0, overShown = false;
  var cam = { x: SIZE / 2, y: SIZE / 2, s: 0.6 };
  var muted = false;

  function newCrowd(name, color, n, isPlayer) {
    var p = roadSpot();
    return { name: name, color: color, x: p.x, y: p.y, vx: 0, vy: 0, n: n, alive: true, isPlayer: !!isPlayer, respawn: 0,
             spin: rand(0, 6.28), lose: 0, kills: 0, joined: 0, peak: n, thinkT: 0, tx: p.x, ty: p.y, mode: 'food',
             aggr: rand(0.2, 1), mv: 0, stuckT: 0, lx: p.x, ly: p.y, dx: 0, dy: 0 };
  }
  function newNeutral(far) {
    var p, tries = 0;
    do { p = roadSpot(); tries++; } while (far && player && player.alive && Math.hypot(p.x - player.x, p.y - player.y) < 450 && tries < 12);
    var a = rand(0, 6.28);
    return { x: p.x, y: p.y, a: a, t: rand(0.5, 2.5), col: 'hsl(' + Math.floor(rand(0, 360)) + ',55%,78%)' };
  }

  function resetWorld(withPlayer, name) {
    crowds = []; neutrals = []; flies = []; player = null; overShown = false;
    var pool = NAMES.slice().sort(function () { return Math.random() - 0.5; });
    for (var i = 0; i < BOTS; i++) crowds.push(newCrowd(pool[i], COLORS[i % COLORS.length], Math.floor(rand(4, 9)), false));
    if (withPlayer) {
      player = newCrowd(name || 'You', PLAYER_COLOR, 5, true);
      var best = null, bd = -1;                                      // start far from the bots
      for (var k = 0; k < 14; k++) {
        var p = roadSpot(), dmin = 1e9;
        crowds.forEach(function (c) { dmin = Math.min(dmin, Math.hypot(c.x - p.x, c.y - p.y)); });
        if (dmin > bd) { bd = dmin; best = p; }
      }
      player.x = best.x; player.y = best.y; player.tx = best.x; player.ty = best.y;
      crowds.push(player);
    }
    for (var m = 0; m < NEUTRALS; m++) neutrals.push(newNeutral(false));
    timeLeft = MATCH_SECONDS;
  }

  /* ---------------------------------------------------------------- input */
  var keys = {}, ptr = { x: 0, y: 0, on: false, touch: false, ox: 0, oy: 0 };
  addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    if (e.target && e.target.tagName === 'INPUT') return;
    keys[k] = true;
    if (k === 'm') muted = !muted;
    if (k.indexOf('arrow') === 0) e.preventDefault();
  });
  addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
  cv.addEventListener('pointermove', function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY;
    if (e.pointerType === 'mouse') ptr.on = true;
  });
  cv.addEventListener('pointerdown', function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY;
    if (e.pointerType !== 'mouse') { ptr.touch = true; ptr.on = true; ptr.ox = e.clientX; ptr.oy = e.clientY; }
    try { cv.setPointerCapture(e.pointerId); } catch (err) { }
  });
  function endTouch(e) { if (e.pointerType !== 'mouse') ptr.on = false; }
  cv.addEventListener('pointerup', endTouch);
  cv.addEventListener('pointercancel', endTouch);

  function inputDir() {
    var dx = 0, dy = 0;
    if (keys.arrowleft || keys.a) dx -= 1;
    if (keys.arrowright || keys.d) dx += 1;
    if (keys.arrowup || keys.w) dy -= 1;
    if (keys.arrowdown || keys.s) dy += 1;
    if (dx || dy) { var l = Math.hypot(dx, dy); return { x: dx / l, y: dy / l }; }
    if (ptr.on) {
      var ex, ey, full;
      if (ptr.touch) { ex = ptr.x - ptr.ox; ey = ptr.y - ptr.oy; full = 60; }
      else { ex = ptr.x - W / 2; ey = ptr.y - H / 2; full = 90; }
      var d = Math.hypot(ex, ey);
      if (d > 8) { var m = Math.min(1, d / full); return { x: ex / d * m, y: ey / d * m }; }
    }
    return { x: 0, y: 0 };
  }
  window.__dir = null;                                               // test hook: force a direction

  /* ---------------------------------------------------------------- sound */
  var ac = null;
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
    } catch (e) { }
  }
  function blip() { if (clock - lastBlip > 0.06) { lastBlip = clock; tone(520 + Math.random() * 180, 0.07, 'sine', 0.05); } }

  /* ---------------------------------------------------------------- AI */
  function steer(c, wantX, wantY) {                                  // pick a free direction close to the wanted one
    var l = Math.hypot(wantX, wantY) || 1, base = Math.atan2(wantY, wantX), look = 58 + radius(c.n) * 0.2;
    var offs = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6];
    for (var i = 0; i < offs.length; i++) {
      var a = base + offs[i], px = c.x + Math.cos(a) * look, py = c.y + Math.sin(a) * look;
      if (px < 30 || py < 30 || px > SIZE - 30 || py > SIZE - 30) continue;
      if (!hitsBuilding(px, py, 20) && !hitsBuilding(c.x + Math.cos(a) * look * 0.5, c.y + Math.sin(a) * look * 0.5, 20)) return { x: Math.cos(a), y: Math.sin(a) };
    }
    return { x: -wantX / l, y: -wantY / l };
  }
  function think(b) {
    var rb = radius(b.n), threat = null, td = 1e9, prey = null, pd = 1e9;
    for (var i = 0; i < crowds.length; i++) {
      var c = crowds[i]; if (c === b || !c.alive) continue;
      var d = Math.hypot(c.x - b.x, c.y - b.y), rc = radius(c.n);
      if (c.n > b.n * 1.1 && d < rc + rb + 300 && d < td) { threat = c; td = d; }
      else if (b.n > c.n * 1.3 && c.n >= 5 && d < rb + 480 && d < pd) { prey = c; pd = d; }
    }
    if (threat) { b.mode = 'flee'; b.tx = b.x + (b.x - threat.x) * 3; b.ty = b.y + (b.y - threat.y) * 3; return; }
    if (prey && b.aggr > 0.35) { b.mode = 'hunt'; b.tx = prey.x; b.ty = prey.y; b.prey = prey; return; }
    var best = null, bd = 1e9;
    for (var k = 0; k < neutrals.length; k++) {
      var nn = neutrals[k], dd = (nn.x - b.x) * (nn.x - b.x) + (nn.y - b.y) * (nn.y - b.y);
      if (dd < bd) { bd = dd; best = nn; }
    }
    if (best) { b.mode = 'food'; b.tx = best.x; b.ty = best.y; }
    else { var p = roadSpot(); b.tx = p.x; b.ty = p.y; }
  }
  function updateBot(b, dt) {
    b.thinkT -= dt;
    if (b.mode === 'hunt' && b.prey && b.prey.alive) { b.tx = b.prey.x; b.ty = b.prey.y; }
    if (b.thinkT <= 0) { b.thinkT = rand(0.3, 0.6); think(b); }
    b.stuckT += dt;
    if (b.stuckT > 1.2) {                                            // not getting anywhere: choose something else
      if (Math.hypot(b.x - b.lx, b.y - b.ly) < 25) { var p = roadSpot(); b.tx = p.x; b.ty = p.y; b.thinkT = 2; }
      b.lx = b.x; b.ly = b.y; b.stuckT = 0;
    }
    var d = steer(b, b.tx - b.x, b.ty - b.y);
    b.dx = d.x; b.dy = d.y;
  }

  /* ---------------------------------------------------------------- update */
  function speedOf(c) { return (c.isPlayer ? 205 : 192) * (1 - Math.min(0.3, c.n / 900)); }

  function moveCrowd(c, dt) {
    var sp = speedOf(c), k = Math.min(1, dt * 9);
    c.vx += (c.dx * sp - c.vx) * k; c.vy += (c.dy * sp - c.vy) * k;
    c.x += c.vx * dt; c.y += c.vy * dt;
    resolve(c, 18);
    c.spin += dt * 0.35;
  }

  function addFly(x, y, to, col, add) { flies.push({ x: x, y: y, to: to, col: col, t: 0, add: add }); }

  function step(dt) {
    clock += dt;

    /* player input */
    if (state === 'play' && player && player.alive) {
      var d = window.__dir || inputDir();
      player.dx = d.x; player.dy = d.y;
      timeLeft -= dt;
      if (timeLeft <= 0) { timeLeft = 0; endGame('time'); }
    } else if (player) { player.dx = 0; player.dy = 0; }

    /* crowds */
    for (var i = 0; i < crowds.length; i++) {
      var c = crowds[i];
      if (!c.alive) {
        if (!c.isPlayer) {
          c.respawn -= dt;
          if (c.respawn <= 0) {                                      // a bot comes back as a small crowd
            var p = roadSpot(); c.x = p.x; c.y = p.y; c.n = Math.floor(rand(4, 8)); c.alive = true; c.vx = c.vy = 0; c.mode = 'food'; c.thinkT = 0; c.lose = 0;
          }
        }
        continue;
      }
      if (!c.isPlayer) updateBot(c, dt);
      moveCrowd(c, dt);
      if (c.n > c.peak) c.peak = c.n;
    }

    /* neutrals wander and get recruited */
    for (var j = neutrals.length - 1; j >= 0; j--) {
      var nn = neutrals[j];
      nn.t -= dt; if (nn.t <= 0) { nn.a = rand(0, 6.28); nn.t = rand(1, 3); }
      nn.x += Math.cos(nn.a) * 28 * dt; nn.y += Math.sin(nn.a) * 28 * dt;
      if (resolve(nn, 5)) nn.a += 3.14 + rand(-0.8, 0.8);
      for (var q = 0; q < crowds.length; q++) {
        var cc = crowds[q]; if (!cc.alive) continue;
        var rr = radius(cc.n) + 3;
        if ((nn.x - cc.x) * (nn.x - cc.x) + (nn.y - cc.y) * (nn.y - cc.y) < rr * rr) {
          addFly(nn.x, nn.y, cc, nn.col, true);
          neutrals.splice(j, 1); break;
        }
      }
    }
    for (var g = 0; g < 8 && neutrals.length < NEUTRALS; g++) neutrals.push(newNeutral(true));

    /* crowd against crowd */
    for (var a = 0; a < crowds.length; a++) {
      var A = crowds[a]; if (!A.alive) continue;
      for (var b = a + 1; b < crowds.length; b++) {
        var B = crowds[b]; if (!B.alive) continue;
        var ra = radius(A.n), rb = radius(B.n), dist = Math.hypot(A.x - B.x, A.y - B.y);
        var big = A.n >= B.n ? A : B, small = big === A ? B : A, rbig = big === A ? ra : rb, rsm = big === A ? rb : ra;
        if (dist < rbig + rsm * 0.35) {
          if (big.n >= small.n * 1.12) {                             // clear winner: takes the loser's people
            var rate = 7 + small.n * 0.8;
            small.lose += rate * dt;
            var take = Math.floor(small.lose);
            if (take > 0) {
              take = Math.min(take, small.n); small.lose -= take; small.n -= take; big.n += take; big.joined += take;
              for (var f = 0; f < Math.min(take, 3); f++) addFly(small.x + rand(-rsm, rsm) * 0.7, small.y + rand(-rsm, rsm) * 0.7, big, small.color, false);
              if (big.isPlayer || small.isPlayer) blip();
            }
            if (small.n <= 0) { small.n = 0; kill(small, big); }
          } else {                                                   // evenly matched: both lose people
            A.lose += 5 * dt; B.lose += 5 * dt;
            var ta = Math.floor(A.lose), tb = Math.floor(B.lose);
            if (ta > 0) { A.lose -= ta; A.n -= Math.min(ta, A.n); }
            if (tb > 0) { B.lose -= tb; B.n -= Math.min(tb, B.n); }
            if (A.n <= 0) kill(A, B);
            if (B.n <= 0) kill(B, A);
          }
        }
      }
    }

    /* flying people */
    for (var m = flies.length - 1; m >= 0; m--) {
      var fl = flies[m]; fl.t += dt / 0.3;
      if (!fl.to.alive) { flies.splice(m, 1); continue; }
      if (fl.t >= 1) {
        if (fl.add) { fl.to.n++; fl.to.joined++; if (fl.to.isPlayer) blip(); }
        flies.splice(m, 1);
      }
    }
  }

  function kill(victim, by) {
    if (!victim.alive) return;
    victim.alive = false; victim.respawn = 4; victim.n = 0;
    if (by && by !== victim) by.kills++;
    if (victim.isPlayer) { tone(220, 0.5, 'sawtooth', 0.09, 70); endGame('eaten', by); }
    else if (by && by.isPlayer) { toast('You absorbed ' + victim.name + '!'); tone(300, 0.25, 'triangle', 0.09, 700); }
  }

  /* ---------------------------------------------------------------- flow */
  function ranking() { return crowds.filter(function (c) { return c.alive; }).sort(function (a, b) { return b.n - a.n; }); }

  function endGame(why, by) {
    if (state !== 'play') return;
    state = 'over';
    var rk = ranking(), pos = rk.indexOf(player) + 1, size = player.alive ? player.n : 0;
    var best = 0; try { best = +localStorage.getItem('cc_best') || 0; } catch (e) { }
    var peak = Math.max(player.peak, size);
    if (peak > best) { best = peak; try { localStorage.setItem('cc_best', String(best)); } catch (e) { } }
    var ord = ['th', 'st', 'nd', 'rd'];
    var title, sub;
    if (why === 'eaten') { title = 'Absorbed!'; sub = (by ? by.name : 'A bigger crowd') + ' swallowed your crowd.'; }
    else if (pos === 1) { title = 'You win!'; sub = 'The biggest crowd in the city is yours.'; }
    else { title = 'Time up!'; sub = 'You finished in ' + pos + (ord[pos % 100 > 10 && pos % 100 < 14 ? 0 : (pos % 10 < 4 ? pos % 10 : 0)]) + ' place.'; }
    $('oTitle').textContent = title; $('oSub').textContent = sub;
    $('oSize').textContent = size; $('oPeak').textContent = peak;
    $('oJoined').textContent = player.joined; $('oKills').textContent = player.kills;
    $('oRank').textContent = why === 'eaten' ? '-' : pos + ' of ' + rk.length;
    $('best').textContent = best;
    $('hud').classList.add('hidden');
    setTimeout(function () { if (state === 'over') $('over').classList.remove('hidden'); }, why === 'eaten' ? 900 : 400);
    window.__result = { why: why, pos: pos, size: size, peak: peak };
  }

  function startGame() {
    var nm = ($('nm').value || '').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 12) || 'You';
    try { localStorage.setItem('cc_name', nm); } catch (e) { }
    resetWorld(true, nm);
    state = 'play';
    $('menu').classList.add('hidden'); $('over').classList.add('hidden'); $('hud').classList.remove('hidden');
    $('hTime').classList.remove('low');
    toast('Absorb people. Avoid bigger crowds!');
    if (ac && ac.state === 'suspended') ac.resume();
    tone(440, 0.12, 'triangle', 0.07); setTimeout(function () { tone(660, 0.15, 'triangle', 0.07); }, 110);
  }
  function toMenu() {
    state = 'menu'; resetWorld(false);
    $('over').classList.add('hidden'); $('hud').classList.add('hidden'); $('menu').classList.remove('hidden');
  }

  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('on'); toastT = 2.2; }

  /* ---------------------------------------------------------------- drawing */
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  }
  addEventListener('resize', resize); resize();

  function drawCity(x0, y0, x1, y1) {
    cx.fillStyle = '#2d333c'; cx.fillRect(Math.max(0, x0), Math.max(0, y0), Math.min(SIZE, x1) - Math.max(0, x0), Math.min(SIZE, y1) - Math.max(0, y0));
    /* road markings */
    cx.strokeStyle = 'rgba(255,255,255,.22)'; cx.lineWidth = 4; cx.setLineDash([30, 26]);
    var i0 = Math.max(0, Math.floor(x0 / CELL)), i1 = Math.min(GRID, Math.ceil(x1 / CELL));
    var j0 = Math.max(0, Math.floor(y0 / CELL)), j1 = Math.min(GRID, Math.ceil(y1 / CELL));
    cx.beginPath();
    for (var i = i0; i <= i1; i++) { cx.moveTo(i * CELL, Math.max(0, y0)); cx.lineTo(i * CELL, Math.min(SIZE, y1)); }
    for (var j = j0; j <= j1; j++) { cx.moveTo(Math.max(0, x0), j * CELL); cx.lineTo(Math.min(SIZE, x1), j * CELL); }
    cx.stroke(); cx.setLineDash([]);
    /* blocks */
    for (var jj = j0; jj < j1; jj++) for (var ii = i0; ii < i1; ii++) {
      var b = blocks[jj * GRID + ii];
      cx.fillStyle = '#5a626e'; cx.fillRect(b.x - 9, b.y - 9, b.w + 18, b.h + 18);             // pavement
      if (b.park) {
        cx.fillStyle = '#3f7d4e'; cx.fillRect(b.x, b.y, b.w, b.h);
        cx.fillStyle = '#4b925c';
        for (var t = 0; t < 7; t++) { var hh = hash(ii * 7 + t, jj * 3 + t); cx.beginPath(); cx.arc(b.x + 20 + (hh % 1000) / 1000 * (b.w - 40), b.y + 20 + ((hh >>> 10) % 1000) / 1000 * (b.h - 40), 15, 0, 6.3); cx.fill(); }
      } else {
        cx.fillStyle = 'rgba(0,0,0,.28)'; cx.fillRect(b.x + 12, b.y + 14, b.w, b.h);            // shadow
        cx.fillStyle = b.col; cx.fillRect(b.x, b.y, b.w, b.h);
        cx.fillStyle = 'rgba(255,255,255,.14)'; cx.fillRect(b.x + 14, b.y + 14, b.w - 28, b.h - 28);
        cx.fillStyle = 'rgba(0,0,0,.18)';
        if (b.det === 0) { cx.fillRect(b.x + 30, b.y + 30, 50, 40); cx.fillRect(b.x + b.w - 90, b.y + b.h - 70, 50, 40); }
        else if (b.det === 1) { cx.fillRect(b.x + b.w / 2 - 4, b.y + 14, 8, b.h - 28); }
        else if (b.det === 2) { cx.beginPath(); cx.arc(b.x + b.w / 2, b.y + b.h / 2, 38, 0, 6.3); cx.fill(); }
        else { cx.fillRect(b.x + 30, b.y + b.h / 2 - 4, b.w - 60, 8); }
      }
    }
    /* city edge */
    cx.strokeStyle = '#ffc533'; cx.lineWidth = 10; cx.strokeRect(0, 0, SIZE, SIZE);
  }

  function dotPos(c, i, k) {
    var r = 5.6 * Math.sqrt(i + 0.5) * k, a = i * 2.39996 + c.spin;
    return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
  }
  function drawCrowd(c, s) {
    var n = Math.min(c.n, MAXDRAW), k = c.n > MAXDRAW ? Math.sqrt(c.n / MAXDRAW) : 1, dr = 4.8 * k, R = radius(c.n);
    cx.fillStyle = 'rgba(0,0,0,.2)'; cx.beginPath(); cx.arc(c.x + 4, c.y + 6, R * 0.95, 0, 6.3); cx.fill();   // soft shadow on the ground
    if (c.isPlayer) { cx.strokeStyle = 'rgba(255,197,51,.55)'; cx.lineWidth = 3 / s; cx.beginPath(); cx.arc(c.x, c.y, R + 4, 0, 6.3); cx.stroke(); }
    cx.fillStyle = c.color; cx.strokeStyle = 'rgba(0,0,0,.35)'; cx.lineWidth = 1.2;
    for (var i = 0; i < n; i++) {
      var p = dotPos(c, i, k), bob = Math.sin(clock * 9 + i * 1.7) * 1.1;
      cx.beginPath(); cx.arc(p.x, p.y + bob, dr, 0, 6.3); cx.fill(); cx.stroke();
    }
    cx.fillStyle = '#fff'; cx.beginPath(); cx.arc(c.x, c.y, dr * 1.15, 0, 6.3); cx.fill(); cx.stroke();      // leader
  }

  function render() {
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx.fillStyle = '#1d2530'; cx.fillRect(0, 0, W, H);

    /* camera */
    var tgt = (state === 'play' && player && player.alive) ? player : camTarget;
    if (state !== 'play' || !tgt || !tgt.alive) {
      var rk = ranking(); camTarget = tgt = rk[0] || null;
    } else camTarget = player;
    if (tgt) {
      var view = 560 + 30 * Math.sqrt(tgt.n), want = Math.min(W, H) / view;
      cam.s += (want - cam.s) * 0.05; cam.x += (tgt.x - cam.x) * 0.12; cam.y += (tgt.y - cam.y) * 0.12;
    }
    var s = cam.s, hw = W / 2 / s, hh = H / 2 / s;
    cx.setTransform(DPR * s, 0, 0, DPR * s, DPR * (W / 2 - cam.x * s), DPR * (H / 2 - cam.y * s));
    var x0 = cam.x - hw - 20, x1 = cam.x + hw + 20, y0 = cam.y - hh - 20, y1 = cam.y + hh + 20;
    drawCity(x0, y0, x1, y1);

    /* pedestrians */
    cx.strokeStyle = 'rgba(0,0,0,.35)'; cx.lineWidth = 1;
    for (var i = 0; i < neutrals.length; i++) {
      var nn = neutrals[i]; if (nn.x < x0 || nn.x > x1 || nn.y < y0 || nn.y > y1) continue;
      cx.fillStyle = nn.col; cx.beginPath(); cx.arc(nn.x, nn.y, 6.5, 0, 6.3); cx.fill(); cx.stroke();
    }
    /* crowds, small first so the big ones sit on top */
    var order = crowds.filter(function (c) { return c.alive; }).sort(function (a, b) { return a.n - b.n; });
    order.forEach(function (c) { var r = radius(c.n); if (c.x > x0 - r && c.x < x1 + r && c.y > y0 - r && c.y < y1 + r) drawCrowd(c, s); });
    /* people flying into a crowd */
    for (var f = 0; f < flies.length; f++) {
      var fl = flies[f], e = fl.t * fl.t * (3 - 2 * fl.t), px = fl.x + (fl.to.x - fl.x) * e, py = fl.y + (fl.to.y - fl.y) * e - Math.sin(fl.t * 3.14) * 14;
      cx.fillStyle = fl.col; cx.beginPath(); cx.arc(px, py, 5, 0, 6.3); cx.fill();
    }

    /* names above crowds (screen space) */
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    cx.textAlign = 'center'; cx.lineJoin = 'round';
    order.forEach(function (c) {
      var sx = (c.x - cam.x) * s + W / 2, sy = (c.y - cam.y) * s + H / 2 - (radius(c.n) + 12) * s - 4;
      if (sx < -80 || sx > W + 80 || sy < -40 || sy > H + 40) return;
      cx.font = '800 ' + (c.isPlayer ? 15 : 13) + 'px system-ui,Arial';
      cx.lineWidth = 4; cx.strokeStyle = 'rgba(0,0,0,.65)'; cx.fillStyle = c.isPlayer ? '#ffc533' : '#fff';
      var label = c.name + '  ' + c.n;
      cx.strokeText(label, sx, sy); cx.fillText(label, sx, sy);
    });
    /* touch joystick */
    if (ptr.touch && ptr.on && state === 'play') {
      cx.strokeStyle = 'rgba(255,255,255,.45)'; cx.lineWidth = 3; cx.beginPath(); cx.arc(ptr.ox, ptr.oy, 46, 0, 6.3); cx.stroke();
      var jd = Math.hypot(ptr.x - ptr.ox, ptr.y - ptr.oy), jm = Math.min(jd, 46) / (jd || 1);
      cx.fillStyle = 'rgba(255,255,255,.55)'; cx.beginPath(); cx.arc(ptr.ox + (ptr.x - ptr.ox) * jm, ptr.oy + (ptr.y - ptr.oy) * jm, 22, 0, 6.3); cx.fill();
    }
  }

  function drawMini() {
    var m = mini.width, k = m / SIZE;
    mx.clearRect(0, 0, m, m); mx.fillStyle = '#2d333c'; mx.fillRect(0, 0, m, m);
    for (var i = 0; i < blocks.length; i++) { var b = blocks[i]; mx.fillStyle = b.park ? '#3f7d4e' : '#6b7480'; mx.fillRect(b.x * k, b.y * k, b.w * k, b.h * k); }
    crowds.forEach(function (c) { if (!c.alive) return; mx.fillStyle = c.isPlayer ? '#ffc533' : c.color; mx.beginPath(); mx.arc(c.x * k, c.y * k, c.isPlayer ? 5 : 3, 0, 6.3); mx.fill(); if (c.isPlayer) { mx.strokeStyle = '#fff'; mx.lineWidth = 1.5; mx.stroke(); } });
  }

  function updateHud() {
    if (state !== 'play' || !player) return;
    $('nCount').textContent = player.n;
    var t = Math.ceil(timeLeft), mm = Math.floor(t / 60), ss = t % 60;
    $('nTime').textContent = mm + ':' + (ss < 10 ? '0' : '') + ss;
    $('hTime').classList.toggle('low', t <= 15);
    var rk = ranking(), html = '', shown = rk.slice(0, 5);
    if (player.alive && shown.indexOf(player) < 0) shown.push(player);
    shown.forEach(function (c) {
      html += '<li' + (c.isPlayer ? ' class="me"' : '') + '><i style="background:' + (c.isPlayer ? PLAYER_COLOR : c.color) + '"></i><span>' + (rk.indexOf(c) + 1) + '. ' + c.name + '</span><em>' + c.n + '</em></li>';
    });
    $('boardList').innerHTML = html;
    drawMini();
  }

  /* ---------------------------------------------------------------- main loop */
  var last = performance.now(), hudAcc = 0;
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    step(dt);
    if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('on'); }
    hudAcc += dt; if (hudAcc > 0.15) { hudAcc = 0; updateHud(); }
    render();
    requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- start up */
  $('play').addEventListener('click', startGame);
  $('again').addEventListener('click', startGame);
  $('home').addEventListener('click', toMenu);
  $('nm').addEventListener('keydown', function (e) { if (e.key === 'Enter') startGame(); });
  try { $('nm').value = localStorage.getItem('cc_name') || ''; $('best').textContent = localStorage.getItem('cc_best') || 0; } catch (e) { }
  resetWorld(false);
  for (var w = 0; w < 120; w++) step(1 / 30);                         // let the demo city fill up behind the menu
  requestAnimationFrame(frame);

  window.__cc = { step: step, get state() { return state; }, get player() { return player; }, get crowds() { return crowds; }, get neutrals() { return neutrals; }, get timeLeft() { return timeLeft; }, set timeLeft(v) { timeLeft = v; }, ranking: ranking, hitsBuilding: hitsBuilding, SIZE: SIZE };
})();
