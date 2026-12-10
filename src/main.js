// URL parameters (all optional):
//   img=input/my.jpg   the image to bring to life (path under the repo folder;
//                      default: the sample in examples/)
//   mode=ascii|flow    ASCII layer, or the strands alone (default ascii)
//   width=1080         output width in px; height follows the image
//   height=2160        output height in px; with both set, the image is
//                      cropped to that shape (e.g. your screen, for a wallpaper)
//   focus=0.5,0.5      which part of the image to keep when cropping
//                      (0–1 across, 0–1 down)
//   wind=auto|35       wind direction in degrees (0 = right, 90 = up); auto
//                      follows the texture's own dominant direction
//   light=130          where the light in the image comes from, in degrees
//   amp=1              sway amount
//   density=1          strand count multiplier
//   loop=12            loop length in seconds
//   fps=30             export frame rate
//   t=0.25             freeze at a loop phase (for stills)
//   export=ascii,flow  render one loop of each listed mode and encode MP4s
// Keys: M switches mode, Space pauses, H toggles dashboard panel.
import * as THREE from 'three';
import { loadImage, deriveMaps } from './maps.js';
import { buildField } from './field.js';
import { makePost } from './post.js';
import { initDashboard } from './dashboard.js';

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) && q.get(k) !== '' ? Number(q.get(k)) : d);
const rad = (deg) => (deg * Math.PI) / 180;
const degOf = (r) => Math.round((((r * 180) / Math.PI) % 360 + 360) % 360);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const even = (v) => Math.max(64, Math.min(3840, Math.round(v / 2) * 2)); // H.264 wants even sizes

const DEFAULTS = {
  mode: 'ascii',
  speed: 1,
  loop: 12,
  windAuto: true,
  lightDeg: 130,
  amp: 1,
  density: 1,
  sat: 0.97,
  glyphBoost: 2.0,
  highlightBoost: 1.3,
  lift: 1.0,
  width: 1080,
  heightAuto: true,
  focusX: 0.5,
  focusY: 0.5,
  fps: 30,
};

const MODES = ['ascii', 'flow'];
const initialFocus = (q.get('focus') || '0.5,0.5').split(',').map(Number);
const initialCropped = q.has('height') && q.get('height') !== '';
const initialWindAuto = !q.get('wind') || q.get('wind') === 'auto';
const isUrlExport = q.has('export');

if (isUrlExport) document.body.classList.add('export-only');

const state = {
  imgSource: { type: 'repo', path: q.get('img') || 'examples/grass.png', name: (q.get('img') || 'examples/grass.png').split('/').pop() },
  mode: MODES.includes(q.get('mode')) ? q.get('mode') : DEFAULTS.mode,
  compareSource: false,
  panelHidden: false,
  paused: q.has('t'),
  t: clamp(num('t', 0), 0, 1),
  speed: DEFAULTS.speed,
  loop: clamp(num('loop', DEFAULTS.loop), 2, 30),
  windAuto: initialWindAuto,
  windDeg: initialWindAuto ? 0 : ((Number(q.get('wind')) % 360) + 360) % 360,
  lightDeg: ((num('light', DEFAULTS.lightDeg) % 360) + 360) % 360,
  amp: clamp(num('amp', DEFAULTS.amp), 0, 2.5),
  density: clamp(num('density', DEFAULTS.density), 0.25, 2.5),
  sat: DEFAULTS.sat,
  glyphBoost: DEFAULTS.glyphBoost,
  highlightBoost: DEFAULTS.highlightBoost,
  lift: DEFAULTS.lift,
  width: even(num('width', DEFAULTS.width)),
  heightAuto: !initialCropped,
  height: initialCropped ? even(num('height', 1080)) : 1080,
  focusX: Number.isFinite(initialFocus[0]) ? clamp(initialFocus[0], 0, 1) : 0.5,
  focusY: Number.isFinite(initialFocus[1]) ? clamp(initialFocus[1], 0, 1) : 0.5,
  rawWidth: 0,
  rawHeight: 0,
  strandCount: 0,
  thumbUrl: '',
  exportModes: { ascii: true, flow: false },
  fps: clamp(Math.round(num('fps', DEFAULTS.fps)), 1, 120),
  exporting: false,
};

const canvas = document.getElementById('c');
const compareImg = document.getElementById('compare-img');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);

let rawImage = null;
let croppedImage = null;
let maps = null;
let field = null;
let post = null;
let activeObjectUrl = null;
let needsRender = true;
let frame = 0;
let exportCancelled = false;

// Cut the largest W:H window out of the image, placed by focus (0–1 each way).
function cropTo(img, aspect, [fx = 0.5, fy = 0.5]) {
  let w = img.width, h = img.height;
  if (w / h > aspect) w = Math.round(h * aspect); else h = Math.round(w / aspect);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  cv.getContext('2d').drawImage(img, (img.width - w) * clamp(fx, 0, 1), (img.height - h) * clamp(fy, 0, 1), w, h, 0, 0, w, h);
  return cv;
}

function makeThumbUrl(img) {
  const s = 96;
  const cv = document.createElement('canvas');
  cv.width = s; cv.height = s;
  const ctx = cv.getContext('2d');
  const side = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, s, s);
  return cv.toDataURL('image/jpeg', 0.82);
}

function exportTagBase() {
  const rawName = (state.imgSource.name || 'image').replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]/gi, '-').replace(/^-+|-+$/g, '') || 'image';
  return rawName + (state.heightAuto ? '' : `-${state.width}x${state.height}`);
}

function infoString() {
  const w = Math.round(((state.windDeg % 360) + 360) % 360);
  return `${state.width}×${state.height} · ${state.strandCount.toLocaleString()} strands · wind ${w}°`;
}

function rebuildFieldAndPost() {
  if (!croppedImage || !maps) return;
  if (post) { post.dispose(); post = null; }
  if (field) { field.dispose(); field = null; }

  const W = state.width;
  const H = state.height;
  renderer.setSize(W, H, false);
  compareImg.width = W;
  compareImg.height = H;

  field = buildField(renderer, {
    image: croppedImage,
    maps,
    width: W,
    height: H,
    wind: rad(state.windDeg),
    light: rad(state.lightDeg),
    amp: state.amp,
    density: state.density,
  });
  post = makePost(renderer, W, H, field, {
    sat: state.sat,
    glyphBoost: state.glyphBoost,
    highlightBoost: state.highlightBoost,
    lift: state.lift,
  });
  state.strandCount = field.count;
  window.livingAscii = { field, post, renderer };
  needsRender = true;
}

function rebuildMapsAndScene() {
  if (!rawImage) return;
  state.width = even(state.width);
  if (state.heightAuto) {
    state.height = even((state.width * rawImage.height) / rawImage.width);
    croppedImage = rawImage;
  } else {
    state.height = even(state.height);
    croppedImage = cropTo(rawImage, state.width / state.height, [state.focusX, state.focusY]);
  }

  if (maps?.tex) maps.tex.dispose();
  maps = deriveMaps(croppedImage);
  if (state.windAuto) state.windDeg = degOf(maps.dominant);

  dashboard.setCompareSrc(croppedImage instanceof HTMLCanvasElement ? croppedImage.toDataURL('image/png') : rawImage.src);
  rebuildFieldAndPost();
  dashboard.sync();
}

async function loadImageSource(url, sourceMeta, objectUrl = null) {
  let nextImage;
  try {
    nextImage = await loadImage(url);
  } catch (e) {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    throw e;
  }
  if (activeObjectUrl && activeObjectUrl !== objectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
  }
  activeObjectUrl = objectUrl;
  rawImage = nextImage;
  state.imgSource = sourceMeta;
  state.rawWidth = rawImage.width;
  state.rawHeight = rawImage.height;
  state.thumbUrl = makeThumbUrl(rawImage);
  rebuildMapsAndScene();
}

function draw(t, f) {
  field.update(t);
  post.renderScene(f);
}

// A long export sends hundreds of large uploads; retry the odd dropped one
// instead of losing the whole loop.
async function upload(url, body) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', body });
      if (res.ok) return res;
      throw new Error(`${url}: HTTP ${res.status}`);
    } catch (e) {
      if (attempt >= 5) throw e;
      console.warn(`retrying ${url} (${e.message})`);
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

async function runExport(modes) {
  state.exporting = true;
  exportCancelled = false;
  const tagBase = exportTagBase();
  const N = Math.round(state.loop * state.fps);
  const hudEl = document.getElementById('hud-info');

  dashboard.syncExport({ active: true, progress: 0, text: `exporting ${modes.join(' + ')} · 0/${N}` });

  try {
    for (let i = 0; i < N; i++) {
      if (exportCancelled) {
        dashboard.syncExport({ active: false, text: 'export cancelled' });
        document.title = 'Living ASCII';
        return;
      }
      draw(i / N, i);
      for (const m of modes) {
        post.output(m);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        await upload(`/frame?tag=${tagBase}-${m}&i=${i}`, blob);
      }
      const status = `exporting ${modes.join(' + ')} · frame ${i + 1}/${N}`;
      hudEl.textContent = status;
      document.title = `${i + 1}/${N}`;
      dashboard.syncExport({ active: true, progress: ((i + 1) / N) * 0.85, text: status });
    }

    const files = [];
    for (let idx = 0; idx < modes.length; idx++) {
      const m = modes[idx];
      if (exportCancelled) {
        dashboard.syncExport({ active: false, text: 'export cancelled' });
        document.title = 'Living ASCII';
        return;
      }
      const encMsg = `encoding ${m}…`;
      hudEl.textContent = encMsg;
      dashboard.syncExport({ active: true, progress: 0.85 + (idx / modes.length) * 0.15, text: encMsg });
      const res = await (await fetch(`/encode?tag=${tagBase}-${m}&fps=${state.fps}`, { method: 'POST' })).json();
      if (res.code !== 0) throw new Error(`ffmpeg failed:\n${res.log}`);
      files.push(res.file);
    }

    hudEl.textContent = `done → ${files.join(', ')}`;
    document.title = 'done';
    dashboard.syncExport({ active: false, progress: 1, text: `done → ${files.join(', ')}`, files });
  } catch (e) {
    console.error(e);
    hudEl.textContent = String(e);
    document.title = 'failed';
    dashboard.syncExport({ active: false, error: String(e.message || e) });
  } finally {
    state.exporting = false;
    needsRender = true;
    dashboard.sync();
  }
}

const dashboard = initDashboard(state, {
  async loadFile(file) {
    const objectUrl = URL.createObjectURL(file);
    try {
      await loadImageSource(objectUrl, { type: 'local', name: file.name }, objectUrl);
      dashboard.showToast(`Loaded ${file.name}`);
    } catch (e) {
      dashboard.showToast('Could not read image');
      console.error(e);
    }
  },
  async loadRepoImage(repoPath) {
    try {
      await loadImageSource(`/${repoPath.replace(/^\/+/, '')}`, {
        type: 'repo',
        path: repoPath,
        name: repoPath.split('/').pop(),
      });
    } catch (e) {
      dashboard.showToast(`Failed to load ${repoPath}`);
      console.error(e);
    }
  },
  setMode(mode) {
    if (!MODES.includes(mode)) return;
    state.mode = mode;
    needsRender = true;
    dashboard.sync();
  },
  setCompare(on) {
    state.compareSource = Boolean(on);
    dashboard.sync();
  },
  togglePanel() {
    state.panelHidden = !state.panelHidden;
    dashboard.sync();
  },
  togglePlay() {
    state.paused = !state.paused;
    needsRender = true;
    dashboard.sync();
  },
  setPhase(t) {
    state.t = clamp(t, 0, 1);
    needsRender = true;
    dashboard.syncPhase(state.t, infoString());
  },
  setSpeed(speed) {
    state.speed = clamp(speed, 0.25, 3);
    dashboard.sync();
  },
  setLoop(loop) {
    state.loop = clamp(Math.round(loop), 2, 30);
    dashboard.sync();
  },
  setLiveField(patch) {
    if ('windAuto' in patch) {
      state.windAuto = patch.windAuto;
      if (state.windAuto && maps) state.windDeg = degOf(maps.dominant);
    }
    if ('windDeg' in patch && !state.windAuto) {
      state.windDeg = ((patch.windDeg % 360) + 360) % 360;
    }
    if ('lightDeg' in patch) {
      state.lightDeg = ((patch.lightDeg % 360) + 360) % 360;
    }
    if ('amp' in patch) {
      state.amp = clamp(patch.amp, 0, 2.5);
    }
    if (field) {
      field.setParams({
        wind: rad(state.windDeg),
        light: rad(state.lightDeg),
        amp: state.amp,
      });
      needsRender = true;
    }
    dashboard.sync();
  },
  setLiveAscii(patch) {
    if ('sat' in patch) state.sat = clamp(patch.sat, 0, 1.5);
    if ('glyphBoost' in patch) state.glyphBoost = clamp(patch.glyphBoost, 0.5, 4);
    if ('highlightBoost' in patch) state.highlightBoost = clamp(patch.highlightBoost, 0.5, 2.5);
    if ('lift' in patch) state.lift = clamp(patch.lift, 0.4, 1.6);
    if (post?.ascii) {
      post.ascii.setParams({
        sat: state.sat,
        glyphBoost: state.glyphBoost,
        highlightBoost: state.highlightBoost,
        lift: state.lift,
      });
      needsRender = true;
    }
    dashboard.sync();
  },
  setDensity(density) {
    state.density = clamp(density, 0.25, 2.5);
    rebuildFieldAndPost();
    dashboard.sync();
  },
  setFrame(patch) {
    if ('width' in patch && Number.isFinite(patch.width)) state.width = even(patch.width);
    if ('heightAuto' in patch) state.heightAuto = Boolean(patch.heightAuto);
    if ('height' in patch && Number.isFinite(patch.height)) state.height = even(patch.height);
    if ('focusX' in patch && Number.isFinite(patch.focusX)) state.focusX = clamp(patch.focusX, 0, 1);
    if ('focusY' in patch && Number.isFinite(patch.focusY)) state.focusY = clamp(patch.focusY, 0, 1);
    rebuildMapsAndScene();
  },
  startExport() {
    if (state.exporting || !field || !post) return;
    const modes = MODES.filter((m) => state.exportModes[m]);
    runExport(modes.length ? modes : ['ascii']);
  },
  cancelExport() {
    exportCancelled = true;
  },
  async saveSnapshot() {
    if (!field || !post) return;
    draw(state.t, frame);
    post.output(state.mode);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exportTagBase()}-${state.mode}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dashboard.showToast('Saved PNG still');
  },
  resetDefaults() {
    Object.assign(state, {
      mode: DEFAULTS.mode,
      speed: DEFAULTS.speed,
      loop: DEFAULTS.loop,
      windAuto: DEFAULTS.windAuto,
      lightDeg: DEFAULTS.lightDeg,
      amp: DEFAULTS.amp,
      density: DEFAULTS.density,
      sat: DEFAULTS.sat,
      glyphBoost: DEFAULTS.glyphBoost,
      highlightBoost: DEFAULTS.highlightBoost,
      lift: DEFAULTS.lift,
      width: DEFAULTS.width,
      heightAuto: DEFAULTS.heightAuto,
      focusX: DEFAULTS.focusX,
      focusY: DEFAULTS.focusY,
      fps: DEFAULTS.fps,
    });
    rebuildMapsAndScene();
  },
  async copyShareUrl() {
    const params = new URLSearchParams();
    if (state.imgSource.type === 'repo' && state.imgSource.path !== 'examples/grass.png') {
      params.set('img', state.imgSource.path);
    }
    if (state.mode !== DEFAULTS.mode) params.set('mode', state.mode);
    if (state.width !== DEFAULTS.width) params.set('width', String(state.width));
    if (!state.heightAuto) {
      params.set('height', String(state.height));
      if (state.focusX !== 0.5 || state.focusY !== 0.5) {
        params.set('focus', `${state.focusX.toFixed(2)},${state.focusY.toFixed(2)}`);
      }
    }
    if (!state.windAuto) params.set('wind', String(Math.round(state.windDeg)));
    if (state.lightDeg !== DEFAULTS.lightDeg) params.set('light', String(Math.round(state.lightDeg)));
    if (state.amp !== DEFAULTS.amp) params.set('amp', String(state.amp));
    if (state.density !== DEFAULTS.density) params.set('density', String(state.density));
    if (state.loop !== DEFAULTS.loop) params.set('loop', String(state.loop));
    if (state.fps !== DEFAULTS.fps) params.set('fps', String(state.fps));
    if (state.paused) params.set('t', state.t.toFixed(3));
    const qs = params.toString();
    const shareUrl = `${location.origin}${location.pathname}${qs ? `?${qs}` : ''}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      return state.imgSource.type === 'local' ? 'Copied URL (local image stays local)' : 'Copied URL';
    } catch {
      return 'Clipboard unavailable';
    }
  },
});

// Keyboard shortcuts
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.key === 'm' || e.key === 'M') {
    state.mode = MODES[(MODES.indexOf(state.mode) + 1) % MODES.length];
    needsRender = true;
    dashboard.sync();
  } else if (e.key === ' ') {
    if (tag === 'BUTTON') return;
    e.preventDefault();
    state.paused = !state.paused;
    needsRender = true;
    dashboard.sync();
  } else if (e.key === 'h' || e.key === 'H') {
    state.panelHidden = !state.panelHidden;
    dashboard.sync();
  }
});

// Boot initial image
try {
  await loadImageSource(`/${state.imgSource.path.replace(/^\/+/, '')}`, state.imgSource);
} catch (e) {
  document.getElementById('hud-info').innerHTML = `Couldn't load <code>${state.imgSource.path}</code>. Choose an image from the dashboard or drop one here.`;
  console.error(e);
}

if (isUrlExport) {
  const modes = q.get('export').split(',').filter((m) => MODES.includes(m));
  runExport(modes.length ? modes : ['ascii']);
} else {
  let lastNow = performance.now();
  const tick = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    if (!state.paused && !state.exporting && field && post) {
      state.t = (state.t + (dt * state.speed) / state.loop) % 1;
      needsRender = true;
    }
    if (needsRender && field && post) {
      draw(state.t, frame++);
      post.output(state.mode);
      needsRender = false;
      dashboard.syncPhase(state.t, infoString());
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
