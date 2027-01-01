// Boot, settings, input, the game loop and the scripted camera moments.
import * as THREE from 'three';
import { Terrain } from './terrain.js';
import * as TX from './textures.js';
import { createSky, FOG_COLOR } from './sky.js';
import { buildProps } from './props.js';
import { buildFlora } from './flora.js';
import { LightPool, makeBeam, makeGlow, setGlowTexture, Particles, makeMotes, createPost } from './fx.js';
import { Stealth, DIFFICULTY } from './ai.js';
import { Player } from './player.js';
import { Humanoid } from './character.js';
import { GameAudio } from './audio.js';
import { Hud } from './hud.js';
import { START, SAVES, DEALER, DEALER_DOOR, CHECKPOST, TOWERS, ROAD, roadZ, wadiX } from './layout.js';
import { mulberry32, clamp, damp, smoothstep, wrapAngle } from './util.js';

const $ = (id) => document.getElementById(id);
const QUALITY = {
  low: { label: 'منخفضة', ratio: 0.75, shadow: 1024, half: 55, msaa: 0, bloom: true, grass: 9000, mist: 14, spots: 3, points: 2, shrubShadows: false },
  medium: { label: 'متوسطة', ratio: 1, shadow: 2048, half: 70, msaa: 2, bloom: true, grass: 18000, mist: 26, spots: 5, points: 3, shrubShadows: false },
  high: { label: 'عالية', ratio: 1.5, shadow: 2048, half: 80, msaa: 4, bloom: true, grass: 28000, mist: 36, spots: 7, points: 4, shrubShadows: true },
  ultra: { label: 'ألترا', ratio: 2, shadow: 4096, half: 95, msaa: 4, bloom: true, grass: 38000, mist: 44, spots: 8, points: 4, shrubShadows: true },
};
const ZONES = [[150, 'جبال الحد'], [-110, 'الوادي'], [-176, 'الخط العام'], [-262, 'السهل'], [-1e9, 'القرية']];

const BRIGHT = { dim: { label: 'خافت', v: 1.0 }, normal: { label: 'عادي', v: 1.24 }, bright: { label: 'ساطع', v: 1.62 } };
const SENS = { slow: { label: 'بطيئة', v: 0.0015 }, mid: { label: 'متوسطة', v: 0.0023 }, fast: { label: 'سريعة', v: 0.0033 } };
const settings = { difficulty: 'normal', quality: 'high', sound: true, bright: 'normal', sens: 'mid' };
try { Object.assign(settings, JSON.parse(localStorage.getItem('darb-settings') || '{}')); } catch { /* storage may be unavailable */ }
const saveSettings = () => { try { localStorage.setItem('darb-settings', JSON.stringify(settings)); } catch { /* ignore */ } };
const storeRun = (data) => { try { if (data) localStorage.setItem('darb-run', JSON.stringify(data)); else localStorage.removeItem('darb-run'); } catch { /* ignore */ } };
const loadRun = () => { try { return JSON.parse(localStorage.getItem('darb-run') || 'null'); } catch { return null; } };

const game = {
  mode: 'loading', time: 0, save: 0, runTime: 0, caughtCount: 0,
  scene: null, camera: null, T: null, lights: null, stealth: null, hud: null, audio: new GameAudio(), dust: null,
};
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const progress = (v, text) => { $('loadFill').style.transform = `scaleX(${v})`; if (text) $('loadText').textContent = text; return nextFrame(); };

async function boot(hot = {}) {
  const canvas = $('view');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  } catch {
    $('loadText').textContent = 'المتصفح ما قدر يشغّل WebGL. جرّب كروم أو إيدج محدّث وفعّل تسريع العتاد.';
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = BRIGHT[settings.bright]?.v ?? 1.24;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0043);
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.12, 2200);
  game.scene = scene; game.camera = camera; game.renderer = renderer;
  const rnd = mulberry32(90210);

  await progress(0.08, 'نرسم الجبال والوادي…');
  const T = new Terrain(); game.T = T;
  const tex = {
    detail: TX.detailTexture(), normal: TX.normalTexture(5, 8, 2.2), waterNormal: TX.normalTexture(19, 5, 1.6),
    leaf: TX.leafTexture(3, false), leafFine: TX.leafTexture(8, true), grass: TX.grassTexture(), glow: TX.glowTexture(),
    mist: TX.mistTexture(), road: TX.roadTexture(), wall: TX.wallTexture(),
  };
  setGlowTexture(tex.glow);
  scene.add(T.buildMesh(tex.detail, tex.normal));

  await progress(0.3, 'نبني القرية ونقطة التفتيش…');
  const props = buildProps(scene, T, tex, rnd);
  await progress(0.48, 'نزرع السمر والنخل…');
  const flora = buildFlora(scene, T, tex, rnd);

  await progress(0.68, 'نطلّع القمر…');
  const sky = createSky(scene);
  {
    const env = new THREE.Scene(); env.add(sky.dome);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.03).texture; scene.environmentIntensity = 0.65;
    pm.dispose(); scene.add(sky.dome);
  }
  const lights = new LightPool(scene, QUALITY[settings.quality].spots, QUALITY[settings.quality].points);
  game.lights = lights;
  for (const c of props.cones) {
    const b = makeBeam(c.color, c.len, c.angle, c.k); b.position.set(c.x, c.y, c.z); b.aim(c.dir); scene.add(b);
    const h = makeGlow(c.color, c.len > 10 ? 3.4 : 1.9); h.position.set(c.x, c.y - 0.1, c.z); scene.add(h);
  }
  game.dust = new Particles(scene, 260, false);
  const sparks = new Particles(scene, 120, true);
  const motes = makeMotes(scene, 380);
  // fire glow and the mast light
  const flames = [0, 1, 2].map((i) => { const s = makeGlow(i ? 0xff7a22 : 0xffc060, 1); s.position.set(props.fire.x, props.fire.y + 0.25 + i * 0.22, props.fire.z); scene.add(s); return s; });
  const blinkers = props.blinkers.map((b) => { const s = makeGlow(b.color, 1.6); s.position.set(b.x, b.y, b.z); scene.add(s); return { s, ...b }; });

  await progress(0.8, 'نوزّع الدوريات…');
  const hud = new Hud(); game.hud = hud;
  const stealth = new Stealth(game); game.stealth = stealth;
  stealth.setDifficulty(settings.difficulty);
  for (const t of props.towers) {
    const head = new THREE.Group();
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.5, metalness: 0.5 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.6, 14), lampMat); body.rotation.x = Math.PI / 2; head.add(body);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.31, 18), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6.4, 7) })); lens.position.z = 0.31; head.add(lens);
    scene.add(head);
    const beam = makeBeam(0xdfe9ff, 40, 0.14, 0.34); scene.add(beam);
    stealth.addTower(t, head, beam);
  }
  stealth.addVehicle('police', -210, 1);
  stealth.addVehicle('border', 190, -1);
  for (const p of props.parked) stealth.addParked(p);
  stealth.makeHeli();

  const player = new Player(game); game.player = player;
  const dealer = new Humanoid('dealer');
  const dealerPos = new THREE.Vector3(DEALER.x - 0.3, props.door.y, DEALER.z + 5.15);
  dealer.root.position.copy(dealerPos); scene.add(dealer.root);
  T.addCircle(dealerPos.x, dealerPos.z, 0.35, 1.8, false);

  await progress(0.92, 'آخر اللمسات…');
  hud.buildMap(T, props.shapes);
  let post = createPost(renderer, scene, camera, QUALITY[settings.quality]);
  let renderScale = 1, slowT = 0, fastT = 0, curMsaa = QUALITY[settings.quality].msaa;

  function applyQuality() {
    const q = QUALITY[settings.quality];
    sky.setShadowSize(q.shadow, q.half);
    flora.setDetail(q);
    lights.setCounts(q.spots, q.points);
    if (q.msaa !== curMsaa) { post.composer.dispose(); post = createPost(renderer, scene, camera, q); curMsaa = q.msaa; }
    post.bloom.enabled = q.bloom;
    resize();
  }
  function resize() {
    const w = window.innerWidth, h = window.innerHeight, q = QUALITY[settings.quality];
    const ratio = Math.min(window.devicePixelRatio || 1, q.ratio) * renderScale;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    post.resize(w, h, ratio);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  applyQuality();

  // ------------------------------------------------------------- input
  const keys = new Set();
  const inp = { lookX: 0, lookY: 0, crouch: false, jump: false, throw: false };
  let locked = false, lockWorks = true, dragging = false, useHeld = false;
  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (game.mode === 'intro' && (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape')) return endIntro();
    if (game.mode === 'play') {
      if (e.code === 'KeyC') inp.crouch = true;
      if (e.code === 'Space') inp.jump = true;
      if (e.code === 'KeyQ') inp.throw = true;
      if (e.code === 'KeyE') useHeld = true;
      if (e.code === 'Escape' || e.code === 'KeyP') pause(true);
    } else if (game.mode === 'pause' && (e.code === 'Escape' || e.code === 'KeyP')) pause(false);
    if (e.code === 'F3') { e.preventDefault(); $('fps').hidden = !$('fps').hidden; }
    if (e.code === 'KeyF' && game.mode !== 'loading') toggleFullscreen();
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.code); if (e.code === 'KeyE') useHeld = false; });
  window.addEventListener('blur', () => { keys.clear(); useHeld = false; });
  document.addEventListener('mousemove', (e) => {
    if (game.mode !== 'play' && game.mode !== 'caught') return;
    if (locked || dragging) { const k = SENS[settings.sens]?.v ?? 0.0023; inp.lookX += e.movementX * k; inp.lookY += e.movementY * k; }
  });
  canvas.addEventListener('mousedown', (e) => {
    if (game.mode !== 'play') return;
    if (!locked && lockWorks) grab();
    if (!locked) dragging = true;
    else if (e.button === 0) inp.throw = true;
  });
  window.addEventListener('mouseup', () => { dragging = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // Pointer lock can be refused (a cooldown after Esc, or a frame that does
  // not allow it). A few refusals in a row switch to drag-to-look for good.
  let lockFails = 0;
  const lockFailed = () => { if (++lockFails >= 3) { lockWorks = false; hud.hint('drag', '', 'اسحب بالماوس على الشاشة عشان تلف الكاميرا، أو استخدم الأسهم.'); } };
  function grab() {
    try {
      const r = canvas.requestPointerLock?.();
      if (r && r.catch) r.catch(lockFailed);
    } catch { lockFailed(); }
  }
  document.addEventListener('pointerlockchange', () => {
    const was = locked;
    locked = document.pointerLockElement === canvas;
    if (locked) lockFails = 0;
    if (was && !locked && game.mode === 'play') pause(true);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && game.mode === 'play') pause(true); });
  document.addEventListener('pointerlockerror', lockFailed);

  function readInput(dt) {
    let mx = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0), mz = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    let sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    inp.lookX += ((keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0)) * 1.9 * dt;
    inp.lookY += ((keys.has('ArrowDown') ? 1 : 0) - (keys.has('ArrowUp') ? 1 : 0)) * 1.2 * dt;
    // gamepad
    let pad = null;
    if (padOK) { try { pad = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.connected) : null; } catch { padOK = false; } }
    if (pad) {
      const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
      mx += dz(pad.axes[0]); mz -= dz(pad.axes[1]);
      inp.lookX += dz(pad.axes[2] || 0) * 2.6 * dt; inp.lookY += dz(pad.axes[3] || 0) * 1.7 * dt;
      const b = (i) => pad.buttons[i] && pad.buttons[i].pressed;
      sprint = sprint || b(7) || b(10);
      const edge = (i, name) => { const now = b(i); if (now && !padPrev[i]) inp[name] = true; padPrev[i] = now; };
      edge(0, 'jump'); edge(1, 'crouch'); edge(2, 'throw');
      useHeld = useHeld || b(3);
      if (b(9) && !padPrev[9]) pause(true);
      padPrev[9] = b(9);
    }
    const out = { mx: clamp(mx, -1, 1), mz: clamp(mz, -1, 1), sprint, crouch: inp.crouch, jump: inp.jump, throw: inp.throw, lookX: inp.lookX, lookY: inp.lookY };
    inp.lookX = inp.lookY = 0; inp.crouch = inp.jump = inp.throw = false;
    return out;
  }
  const padPrev = {};
  let padOK = true; // some frames forbid the gamepad API

  // ------------------------------------------------------ menus & flow
  const cycle = (obj, cur) => { const k = Object.keys(obj); return k[(k.indexOf(cur) + 1) % k.length]; };
  const fullscreenOn = () => !!document.fullscreenElement;
  function toggleFullscreen() {
    try {
      const r = fullscreenOn() ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      if (r && r.catch) r.catch(() => hud.toast('المتصفح ما سمح بملء الشاشة هنا.'));
    } catch { /* not allowed in this frame */ }
  }
  document.addEventListener('fullscreenchange', () => optionText());
  const OPTIONS = [
    ['الصعوبة', () => DIFFICULTY[settings.difficulty].label, () => { settings.difficulty = cycle(DIFFICULTY, settings.difficulty); stealth.setDifficulty(settings.difficulty); }],
    ['الجرافيكس', () => QUALITY[settings.quality].label, () => { settings.quality = cycle(QUALITY, settings.quality); applyQuality(); render(0); }],
    ['السطوع', () => BRIGHT[settings.bright].label, () => { settings.bright = cycle(BRIGHT, settings.bright); renderer.toneMappingExposure = BRIGHT[settings.bright].v; render(0); }],
    ['الماوس', () => SENS[settings.sens].label, () => { settings.sens = cycle(SENS, settings.sens); }],
    ['الصوت', () => (settings.sound ? 'شغّال' : 'مكتوم'), () => { settings.sound = !settings.sound; game.audio.setVolume(settings.sound ? 0.8 : 0); }],
    ['ملء الشاشة', () => (fullscreenOn() ? 'شغّال' : 'مطفي'), () => toggleFullscreen()],
  ];
  const optionButtons = [];
  for (const host of [$('menuOptions'), $('pauseOptions')]) {
    OPTIONS.forEach(([name, value, act], i) => {
      const b = document.createElement('button');
      b.className = 'opt'; b.type = 'button'; b.id = `${host.id}-${i}`;
      const label = document.createElement('span'); label.textContent = name;
      const val = document.createElement('b');
      b.append(label, val);
      b.onclick = () => { act(); optionText(); saveSettings(); game.audio.click(); };
      host.append(b); optionButtons.push([val, value]);
    });
  }
  function optionText() { for (const [el, value] of optionButtons) el.textContent = value(); }
  optionText();

  function showMenu() {
    game.mode = 'menu';
    $('menu').hidden = false; hud.show(false); $('end').hidden = true; $('pause').hidden = true; $('dot').hidden = true;
    $('btnContinue').hidden = game.save === 0;
    player.spawn(START); stealth.reset();
  }
  function startRun(fromSave) {
    game.audio.start(); game.audio.setVolume(settings.sound ? 0.8 : 0); game.audio.suspend(false);
    $('menu').hidden = true; $('end').hidden = true; $('pause').hidden = true;
    if (!fromSave) { game.save = 0; game.runTime = 0; game.caughtCount = 0; stealth.spotted = 0; storeRun(null); }
    stealth.reset();
    player.spawn(SAVES[game.save]);
    player.rig.bundle.visible = true;
    if (lockWorks) grab();
    if (fromSave) beginPlay(); else beginIntro();
  }
  function beginPlay() {
    game.mode = 'play'; hud.show(true); hud.bars(false); hud.caption(null); $('skip').hidden = true; $('dot').hidden = false;
    post.u.fade.value = 0; fadeTo = 0;
    hintClock = 0;
  }
  function pause(on) {
    if (on && game.mode !== 'play') return;
    game.mode = on ? 'pause' : 'play';
    $('pause').hidden = !on; game.audio.suspend(on);
    if (on) { if (document.pointerLockElement) document.exitPointerLock(); } else { if (lockWorks) grab(); last = performance.now(); }
  }
  $('btnStart').onclick = () => startRun(false);
  $('btnContinue').onclick = () => startRun(true);
  $('btnResume').onclick = () => pause(false);
  $('btnRetry').onclick = () => { $('pause').hidden = true; startRun(true); };
  $('btnRestart').onclick = () => { $('pause').hidden = true; game.audio.suspend(false); showMenu(); };
  $('skip').onclick = () => endIntro();

  // ---------------------------------------------------- scripted camera
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  let shots = [], shotI = 0, shotT = 0, fadeTo = 0;
  function beginIntro() {
    game.mode = 'intro'; hud.show(false); hud.bars(true); $('skip').hidden = false;
    const dy = props.door.y, t1 = TOWERS[0], ty = T.heightAt(t1.x, t1.z), py = player.pos.y, px = player.pos.x, pz = player.pos.z;
    const cy = ROAD.height;
    shots = [
      { dur: 4.6, a: V(DEALER_DOOR.x + 9, dy + 2.6, DEALER_DOOR.z + 15), b: V(DEALER_DOOR.x + 5, dy + 2.0, DEALER_DOOR.z + 8.5), la: V(DEALER.x, dy + 2.2, DEALER.z + 2), title: 'بيت البيّاع', sub: 'قرية في سهل جيزان · الفانوس الأخضر علامتك' },
      { dur: 4.4, a: V(CHECKPOST.x - 36, cy + 6.5, CHECKPOST.z + 24), b: V(CHECKPOST.x - 26, cy + 3.6, CHECKPOST.z + 17), la: V(CHECKPOST.x + 2, cy + 1.6, CHECKPOST.z + 2), title: 'الخط العام', sub: 'نقطة تفتيش، ودوريات ما توقف' },
      { dur: 4.6, a: V(t1.x - 26, ty + 7, t1.z - 40), b: V(t1.x - 20, ty + 5, t1.z - 32), la: V(t1.x + 2, ty + 7.5, t1.z + 4), title: 'جبال الحد', sub: 'أبراج وكشافات، وحرس على كل درب' },
      { dur: 5.2, a: V(px + 2.6, py + 1.25, pz - 4.2), b: V(px + 0.6, py + 2.0, pz + 4.6), la: V(px, py + 1.3, pz - 1.5), title: 'الليلة', sub: 'وصّل الشحنة قبل الفجر', toPlayer: true },
    ];
    shotI = 0; shotT = 0; post.u.fade.value = 1;
    hud.caption(shots[0].title, shots[0].sub);
  }
  function endIntro() { if (game.mode === 'intro') beginPlay(); }
  function runShot(dt) {
    const s = shots[shotI];
    shotT += dt;
    const u = clamp(shotT / s.dur, 0, 1), e = smoothstep(0, 1, u);
    camera.position.lerpVectors(s.a, s.b, e);
    camera.lookAt(s.la);
    if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
    post.u.fade.value = Math.max(1 - smoothstep(0, 0.7, shotT), s.toPlayer ? 0 : smoothstep(s.dur - 0.6, s.dur, shotT));
    if (shotT >= s.dur) {
      shotI++; shotT = 0;
      if (shotI >= shots.length) return beginPlay();
      hud.caption(shots[shotI].title, shots[shotI].sub);
    }
  }

  // --------------------------------------------------------- outcomes
  let endT = 0, endBy = '', hintClock = 0, useT = 0;
  game.onAlert = () => { hud.hint('alert', 'Shift', 'انكشفت! اركض واكسر خط النظر، وبعدها انحنِ في شجيرة لين يروحون.'); };
  game.onLost = () => { hud.toast('ضيّعوك. خلّك هادي.'); };
  game.onCaught = (by) => {
    if (game.mode !== 'play') return;
    game.mode = 'caught'; endT = 0; endBy = by.who || 'الدورية'; game.caughtCount++;
    player.frozen = true; player.handsUp = true; player.crouch = false;
    stealth.holdAll(player.pos.x, player.pos.z);
    hud.subtitle(endBy, by.car ? 'وقّف! لا تتحرك!' : 'مسكتك. يدينك فوق!');
    game.audio.lose(); hud.prompt(null);
  };
  function showEnd(kind) {
    if (document.pointerLockElement) document.exitPointerLock();
    $('dot').hidden = true;
    const e = $('end'); e.dataset.kind = kind; e.hidden = false; hud.show(false);
    const mm = Math.floor(game.runTime / 60), ss = String(Math.floor(game.runTime % 60)).padStart(2, '0');
    const stats = [['الوقت', `${mm}:${ss}`], ['مرات الانكشاف', stealth.spotted], ['مرات القبض', game.caughtCount]];
    if (kind === 'win') {
      const rank = stealth.spotted === 0 && game.caughtCount === 0 ? 'شبح الجبل' : stealth.spotted <= 2 && game.caughtCount === 0 ? 'ذيب الوادي' : game.caughtCount <= 1 ? 'ولد الدرب' : 'مبتدئ محظوظ';
      stats.push(['لقبك', rank]);
      storeRun(null);
      $('endKicker').textContent = 'وصلت'; $('endTitle').textContent = 'تم التسليم';
      $('endText').textContent = 'الفانوس الأخضر انطفى وراك، والباب تسكّر. الليلة عدّت.';
      $('btnEndMain').textContent = 'العب من جديد'; $('btnEndAlt').textContent = 'القائمة';
      $('btnEndMain').onclick = () => startRun(false); $('btnEndAlt').onclick = () => { game.save = 0; showMenu(); };
    } else {
      $('endKicker').textContent = endBy; $('endTitle').textContent = 'انقبض عليك';
      $('endText').textContent = `بترجع من آخر نقطة: ${SAVES[game.save].name}.`;
      $('btnEndMain').textContent = 'حاول مرة ثانية'; $('btnEndAlt').textContent = 'القائمة';
      $('btnEndMain').onclick = () => startRun(true); $('btnEndAlt').onclick = () => showMenu();
    }
    $('endStats').innerHTML = stats.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    $('btnEndMain').focus();
  }

  // ------------------------------------------------------------- loop
  const blindP = { x: 1e6, y: 0, z: 1e6, crouch: true, inBush: true, speed: 0, lit: 0 };
  const P = { x: 0, y: 0, z: 0, crouch: false, inBush: false, speed: 0, lit: 0 };
  const tmp = new THREE.Vector3();

  function tick(dt) {
    game.time += dt;
    const t = game.time;
    lights.begin();
    const playing = game.mode === 'play';

    if (playing) {
      game.runTime += dt;
      player.update(dt, readInput(dt));
      P.x = player.pos.x; P.y = player.pos.y; P.z = player.pos.z; P.crouch = player.crouch; P.inBush = player.inBush; P.speed = player.speed;
      stealth.update(dt, P);
      player.lit = P.lit;
      player.updateCamera(dt, camera);
      gameplay(dt);
    } else {
      const frozenInput = { mx: 0, mz: 0, lookX: 0, lookY: 0 };
      if (game.mode === 'caught') {
        readInput(dt);
        player.update(dt, frozenInput); stealth.update(dt, blindP); player.updateCamera(dt, camera);
        endT += dt;
        camera.fov = damp(camera.fov, 44, 1.5, dt); camera.updateProjectionMatrix();
        fadeTo = endT > 2.2 ? 1 : 0;
        if (endT > 3.3) { game.mode = 'end'; showEnd('lose'); }
      } else if (game.mode === 'deliver') {
        player.update(dt, frozenInput); stealth.update(dt, blindP);
        endT += dt;
        const dp = dealerPos;
        tmp.set(dp.x + 2.5 - endT * 0.14, dp.y + 1.55, dp.z + 5.4 - endT * 0.16);
        camera.position.copy(tmp); camera.lookAt(dp.x - 0.1, dp.y + 1.2, dp.z + 0.4);
        if (camera.fov !== 42) { camera.fov = 42; camera.updateProjectionMatrix(); }
        player.give = endT > 0.7 && endT < 2.6;
        if (endT > 1.7 && player.rig.bundle.visible) { player.rig.bundle.visible = false; game.audio.win(); }
        fadeTo = endT > 3.6 ? 1 : 0;
        if (endT > 4.8) { game.mode = 'end'; hud.bars(false); showEnd('win'); }
      } else if (game.mode === 'intro') {
        player.update(dt, frozenInput); stealth.update(dt, blindP);
        runShot(dt);
      } else {
        // menu and end screens: the world keeps living behind the glass
        player.update(dt, frozenInput); stealth.update(dt, blindP);
        const a = Math.sin(t * 0.07) * 0.35 + 0.55, px = player.pos.x, py = player.pos.y, pz = player.pos.z;
        camera.position.set(px + Math.sin(a) * 5.4, py + 2.1 + Math.sin(t * 0.11) * 0.25, pz + Math.cos(a) * 5.4);
        camera.lookAt(px + 2.6, py + 1.5, pz - 6);
        if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
        fadeTo = 0;
      }
    }
    if (window.__camHook) window.__camHook(camera);
    if (game.mode !== 'intro') post.u.fade.value = damp(post.u.fade.value, fadeTo, 3, dt);

    // fixed lights: fire, lamps, floodlights, the lantern
    for (const l of props.lights) {
      const k = l.flicker ? 0.75 + 0.25 * Math.sin(t * 11) * Math.sin(t * 17.3) + 0.12 * Math.sin(t * 31) : 1;
      if (l.kind === 'spot') lights.spot(l.x, l.y, l.z, l.dir, l.color, l.intensity, l.range, l.angle, l.prio, 0.7);
      else lights.point(l.x, l.y, l.z, l.color, l.intensity * k, l.range, l.prio);
    }
    lights.commit(camera.position);

    // ambience
    flames.forEach((s, i) => { const f = 0.8 + 0.3 * Math.sin(t * (9 + i * 3.1) + i) * Math.sin(t * 5.7 + i * 2); s.scale.set(1.5 * f - i * 0.25, 1.9 * f - i * 0.3, 1); });
    if (Math.random() < dt * 14) sparks.emit(props.fire.x + (Math.random() - 0.5) * 0.4, props.fire.y + 0.4, props.fire.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.6, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 0.6, 1.1 + Math.random(), 0.1, -0.05, 1.6, 0.7, 0.2, 1, -0.4);
    for (const b of blinkers) b.s.visible = (t % b.period) < 0.35;
    const dDealer = Math.hypot(camera.position.x - dealerPos.x, camera.position.z - dealerPos.z);
    dealer.root.visible = dDealer < 150;
    if (dDealer < 150) {
      const toP = Math.atan2(player.pos.x - dealerPos.x, player.pos.z - dealerPos.z);
      dealer.root.rotation.y = Math.hypot(player.pos.x - dealerPos.x, player.pos.z - dealerPos.z) < 14 ? wrapAngle(toP) * 0.6 : 0;
      dealer.update(dt, { speed: 0, crouch: false, grounded: true, give: game.mode === 'deliver' && endT > 1.2 && endT < 3.2, x: dealerPos.x, y: dealerPos.y, z: dealerPos.z, yaw: 0 });
    }
    sky.follow(game.mode === 'play' || game.mode === 'caught' || game.mode === 'menu' ? player.pos : camera.position);
    sky.update(t); flora.update(t); game.dust.update(dt); sparks.update(dt); motes.update(t, camera.position);

    // post and sound
    const lvl = playing ? stealth.level : 0, det = playing ? stealth.maxDetect : 0;
    post.u.time.value = t;
    post.u.alert.value = damp(post.u.alert.value, lvl === 2 || game.mode === 'caught' ? 1 : 0, 3, dt);
    post.u.detect.value = damp(post.u.detect.value, lvl < 2 ? det : 0, 5, dt);
    const cx = camera.position.x, cz = camera.position.z;
    camera.getWorldDirection(tmp);
    game.audio.listen(cx, cz, Math.atan2(tmp.x, tmp.z));
    game.audio.update(dt, {
      level: lvl, detect: det,
      height: clamp(camera.position.y / 110, 0, 1),
      water: clamp(1 - Math.abs(cx - wadiX(cz)) / 30, 0, 1) * (cz < 170 ? 1 : 0),
      fire: clamp(1 - Math.hypot(cx - props.fire.x, cz - props.fire.z) / 28, 0, 1),
      cars: stealth.vehicles, heli: stealth.heli.active ? stealth.heli : null,
    });

    if (playing) {
      const g = stealth.guards.filter((q) => q.active).map((q) => ({ x: q.x, z: q.z, state: q.state, view: q.yaw + q.look, half: 0.62, range: 17 }));
      hud.update(dt, {
        x: player.pos.x, z: player.pos.z, yaw: player.yaw, camYaw: player.camYaw, goal: DEALER_DOOR, level: lvl, detect: det,
        threats: stealth.threats, guards: g, showGuards: settings.difficulty !== 'hard', stamina: player.stamina, tired: player.tired,
        crouch: player.crouch, sprint: player.sprinting, cover: player.inBush && player.crouch, lit: player.lit,
        zone: ZONES.find(([z]) => player.pos.z > z)[1], time: t,
      });
    }
  }

  function gameplay(dt) {
    const p = player.pos;
    // save points
    const reach = game.save < 1 && p.z < SAVES[1].z + 6 ? 1 : game.save < 2 && p.z < roadZ(p.x) - 22 ? 2 : 0;
    if (reach) {
      game.save = reach; hud.toast(`نقطة حفظ: ${SAVES[reach].name}`);
      storeRun({ save: game.save, runTime: game.runTime, caught: game.caughtCount, spotted: stealth.spotted });
    }
    // tips, in the order a new player needs them
    hintClock += dt;
    if (hintClock > 1.2) hud.hint('move', 'WASD', 'تحرّك، ولف الكاميرا بالماوس. الفانوس الأخضر في القرية هو وجهتك.');
    if (hintClock > 10) hud.hint('crouch', 'C', 'انحنِ. خطوتك ما تُسمع، ويصعب يشوفونك في العتمة.');
    if (hintClock > 20 && player.inBush) hud.hint('bush', 'C', 'وأنت منحني داخل الشجيرة ما أحد يشوفك إلا لو وقف فوق راسك.');
    if (hintClock > 26) {
      let near = 1e9; for (const q of stealth.guards) if (q.active) near = Math.min(near, Math.hypot(q.x - p.x, q.z - p.z));
      if (near < 42) hud.hint('stone', 'Q', 'ارمِ حصاة بعيد عنك. الحارس يروح يشوف الصوت، وأنت تعدّي.');
    }
    if (player.tired) hud.hint('tired', 'Shift', 'انقطع نَفَسك. الركض سريع، بس يتعبك ويُسمع من بعيد.');
    if (player.lit > 0.5 && stealth.level < 2) hud.hint('light', '', 'أنت في النور. الكشافات والأعمدة تفضحك حتى لو منحني.');
    // handing over the load
    const d = Math.hypot(p.x - DEALER_DOOR.x, p.z - DEALER_DOOR.z);
    if (d < 3.4) {
      if (stealth.level === 2) { hud.prompt('ضيّع اللي وراك أول، ما تسلّم والشرطة شايفتك', 0); useT = 0; }
      else {
        useT = useHeld ? useT + dt : 0;
        hud.prompt('اضغط مطوّلاً وسلّم الشحنة', clamp(useT / 0.9, 0, 1));
        if (useT > 0.9) {
          game.mode = 'deliver'; endT = 0; useT = 0;
          player.frozen = true; player.crouch = false; player.vel.set(0, 0, 0);
          player.pos.set(dealerPos.x + 0.1, props.door.y, dealerPos.z + 1.45); player.yaw = Math.PI;
          hud.prompt(null); hud.show(false); hud.bars(true); $('dot').hidden = true;
          if (document.pointerLockElement) document.exitPointerLock();
        }
      }
    } else { hud.prompt(null); useT = 0; }
  }

  function render(dt) { post.render(dt); }

  let last = performance.now(), fpsT = 0, fpsN = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000; last = now;
    if (game.mode === 'pause' || window.__hold) return;
    const dt = Math.min(raw, 0.05);
    tick(dt); render(dt);
    // keep the frame rate up by trading resolution
    fpsT += raw; fpsN++;
    if (raw > 0.024) { slowT += raw; fastT = 0; } else if (raw < 0.0125) { fastT += raw; slowT = Math.max(0, slowT - raw); } else { slowT = Math.max(0, slowT - raw * 0.5); fastT = 0; }
    if (slowT > 2 && renderScale > 0.56) { renderScale = Math.max(0.55, renderScale - 0.12); slowT = 0; resize(); }
    if (fastT > 6 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.08); fastT = 0; resize(); }
    if (fpsT > 0.5) { $('fps').textContent = `${Math.round(fpsN / fpsT)} fps · ${Math.round(renderScale * 100)}% · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000) | 0}k tris`; fpsT = 0; fpsN = 0; }
  }

  // keep settings and the save point across a republish of the page
  window.claude?.hot?.snapshot?.(() => ({ save: game.save, settings }));
  if (hot && hot.settings) { Object.assign(settings, hot.settings); optionText(); applyQuality(); stealth.setDifficulty(settings.difficulty); renderer.toneMappingExposure = BRIGHT[settings.bright]?.v ?? 1.24; }
  const kept = loadRun();
  if (kept && kept.save > 0 && kept.save < SAVES.length) { game.save = kept.save; game.runTime = kept.runTime || 0; game.caughtCount = kept.caught || 0; stealth.spotted = kept.spotted || 0; }
  if (hot && hot.save) game.save = hot.save;

  showMenu();
  tick(0.016); render(0.016);
  await progress(1, 'جاهز');
  $('loading').classList.add('done');
  setTimeout(() => { $('loading').hidden = true; }, 900);
  requestAnimationFrame((n) => { last = n; frame(n); });

  // handles for automated checks
  window.__game = { game, player, stealth, T, props, tick, render, startRun, beginPlay, camera, renderer, flora, settings, applyQuality, post, showMenu, pause };
}

const hot = window.claude?.hot;
if (hot?.ready) hot.ready((data) => boot(data || {})); else boot(hot?.data ?? {});
