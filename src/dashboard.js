// Dashboard UI controller: binds controls, local image picking/drop/paste,
// repo library listing, interactive wind compass and crop focus pad, and export UI.

const $ = (id) => document.getElementById(id);

function bindSlider(inputEl, onValue, { parse = Number } = {}) {
  inputEl.addEventListener('input', () => onValue(parse(inputEl.value), false));
  inputEl.addEventListener('change', () => onValue(parse(inputEl.value), true));
}

function debounce(fn, ms) {
  let id = null;
  return (...args) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...args), ms);
  };
}

export function initDashboard(state, actions) {
  const els = {
    app: $('app'),
    stage: $('stage'),
    brandSub: $('brand-sub'),
    btnAscii: $('btn-mode-ascii'),
    btnFlow: $('btn-mode-flow'),
    btnCompare: $('btn-compare'),
    btnPanel: $('btn-panel'),
    compareImg: $('compare-img'),
    btnPlay: $('btn-play'),
    phase: $('ctrl-phase'),
    valPhase: $('val-phase'),
    hudInfo: $('hud-info'),
    srcDims: $('src-dims'),
    srcThumb: $('src-thumb'),
    srcName: $('src-name'),
    fileInput: $('file-input'),
    repoImages: $('repo-images'),
    btnRefreshImages: $('btn-refresh-images'),
    motionBadge: $('motion-badge'),
    speed: $('ctrl-speed'),
    valSpeed: $('val-speed'),
    speedPresets: $('speed-presets'),
    loop: $('ctrl-loop'),
    valLoop: $('val-loop'),
    amp: $('ctrl-amp'),
    valAmp: $('val-amp'),
    btnWindAuto: $('btn-wind-auto'),
    wind: $('ctrl-wind'),
    valWind: $('val-wind'),
    windCompass: $('wind-compass'),
    windNeedle: $('wind-needle'),
    strandBadge: $('strand-badge'),
    light: $('ctrl-light'),
    valLight: $('val-light'),
    density: $('ctrl-density'),
    valDensity: $('val-density'),
    sat: $('ctrl-sat'),
    valSat: $('val-sat'),
    glyphBoost: $('ctrl-glyph-boost'),
    valGlyphBoost: $('val-glyph-boost'),
    highlightBoost: $('ctrl-highlight-boost'),
    valHighlightBoost: $('val-highlight-boost'),
    lift: $('ctrl-lift'),
    valLift: $('val-lift'),
    resBadge: $('res-badge'),
    resPresets: $('res-presets'),
    width: $('ctrl-width'),
    height: $('ctrl-height'),
    btnHeightAuto: $('btn-height-auto'),
    valFocus: $('val-focus'),
    focusPad: $('focus-pad'),
    focusDot: $('focus-dot'),
    focusX: $('ctrl-focus-x'),
    focusY: $('ctrl-focus-y'),
    exportLayerChips: $('export-layer-chips'),
    fps: $('ctrl-fps'),
    btnExport: $('btn-export'),
    btnSnapshot: $('btn-snapshot'),
    exportProgress: $('export-progress'),
    exportProgressFill: $('export-progress-fill'),
    exportProgressText: $('export-progress-text'),
    exportLinks: $('export-links'),
    btnReset: $('btn-reset'),
    btnCopyUrl: $('btn-copy-url'),
    toast: $('toast'),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.textContent = ''; }, 2400);
  }

  let repoList = [];
  async function refreshRepoImages() {
    try {
      const res = await fetch('/api/images');
      if (!res.ok) return;
      const data = await res.json();
      repoList = data.images || [];
      renderRepoSelect();
    } catch {
      // Ignore offline/transient fetch error
    }
  }

  function renderRepoSelect() {
    const sel = els.repoImages;
    sel.innerHTML = '';
    if (state.imgSource.type === 'local') {
      const opt = document.createElement('option');
      opt.value = '__local__';
      opt.textContent = `Uploaded · ${state.imgSource.name}`;
      opt.selected = true;
      sel.appendChild(opt);
    }
    for (const item of repoList) {
      const opt = document.createElement('option');
      opt.value = item.path;
      opt.textContent = `${item.group}/${item.name}`;
      if (state.imgSource.type === 'repo' && state.imgSource.path === item.path) {
        opt.selected = true;
      }
      sel.appendChild(opt);
    }
    if (!sel.options.length) {
      const opt = document.createElement('option');
      opt.value = state.imgSource.path || 'examples/grass.png';
      opt.textContent = state.imgSource.path || 'examples/grass.png';
      sel.appendChild(opt);
    }
  }

  // ---- File picker, Drag-and-drop, Clipboard Paste ----

  function handleFiles(files) {
    const file = Array.from(files || []).find((f) => f.type.startsWith('image/'));
    if (!file) {
      showToast('Pick an image file');
      return;
    }
    actions.loadFile(file);
  }

  els.fileInput.addEventListener('change', () => {
    if (els.fileInput.files?.length) handleFiles(els.fileInput.files);
    els.fileInput.value = '';
  });

  let dragDepth = 0;
  els.stage.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    els.stage.classList.add('dragging');
  });
  els.stage.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  els.stage.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.stage.classList.remove('dragging');
  });
  els.stage.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.stage.classList.remove('dragging');
    handleFiles(e.dataTransfer?.files);
  });

  window.addEventListener('paste', (e) => {
    const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (file) actions.loadFile(file);
  });

  els.repoImages.addEventListener('change', () => {
    const val = els.repoImages.value;
    if (val && val !== '__local__') actions.loadRepoImage(val);
  });
  els.btnRefreshImages.addEventListener('click', refreshRepoImages);

  // ---- Stage Header & Transport ----

  els.btnAscii.addEventListener('click', () => actions.setMode('ascii'));
  els.btnFlow.addEventListener('click', () => actions.setMode('flow'));
  els.btnCompare.addEventListener('click', () => actions.setCompare(!state.compareSource));
  els.btnPanel.addEventListener('click', () => actions.togglePanel());
  els.btnPlay.addEventListener('click', () => actions.togglePlay());

  bindSlider(els.phase, (v) => actions.setPhase(v));

  // ---- Motion & Speed ----

  bindSlider(els.speed, (v) => actions.setSpeed(v));
  els.speedPresets.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-speed]');
    if (!btn) return;
    actions.setSpeed(Number(btn.dataset.speed));
  });

  bindSlider(els.loop, (v) => actions.setLoop(v));
  bindSlider(els.amp, (v) => actions.setLiveField({ amp: v }));

  els.btnWindAuto.addEventListener('click', () => {
    actions.setLiveField({ windAuto: !state.windAuto });
  });
  bindSlider(els.wind, (v) => actions.setLiveField({ windAuto: false, windDeg: v }));

  function updateWindFromPointer(e) {
    const r = els.windCompass.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = -(e.clientY - (r.top + r.height / 2));
    const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    actions.setLiveField({ windAuto: false, windDeg: Math.round(deg) });
  }
  let windDragging = false;
  els.windCompass.addEventListener('pointerdown', (e) => {
    windDragging = true;
    els.windCompass.setPointerCapture(e.pointerId);
    updateWindFromPointer(e);
  });
  els.windCompass.addEventListener('pointermove', (e) => {
    if (windDragging) updateWindFromPointer(e);
  });
  els.windCompass.addEventListener('pointerup', () => { windDragging = false; });
  els.windCompass.addEventListener('pointercancel', () => { windDragging = false; });

  // ---- Light & ASCII ----

  bindSlider(els.light, (v) => actions.setLiveField({ lightDeg: v }));

  const debouncedDensity = debounce((v) => actions.setDensity(v), 90);
  bindSlider(els.density, (v, commit) => {
    els.valDensity.textContent = `${v.toFixed(2)}×`;
    if (commit) actions.setDensity(v);
    else debouncedDensity(v);
  });

  bindSlider(els.sat, (v) => actions.setLiveAscii({ sat: v }));
  bindSlider(els.glyphBoost, (v) => actions.setLiveAscii({ glyphBoost: v }));
  bindSlider(els.highlightBoost, (v) => actions.setLiveAscii({ highlightBoost: v }));
  bindSlider(els.lift, (v) => actions.setLiveAscii({ lift: v }));

  // ---- Frame & Crop ----

  const debouncedFrame = debounce((patch) => actions.setFrame(patch), 160);

  els.resPresets.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-w]');
    if (!btn) return;
    const w = Number(btn.dataset.w);
    const h = btn.dataset.h === 'auto' ? null : Number(btn.dataset.h);
    actions.setFrame({ width: w, heightAuto: h === null, ...(h !== null ? { height: h } : {}) });
  });

  els.width.addEventListener('change', () => {
    actions.setFrame({ width: Number(els.width.value) });
  });
  els.height.addEventListener('change', () => {
    actions.setFrame({ heightAuto: false, height: Number(els.height.value) });
  });
  els.btnHeightAuto.addEventListener('click', () => {
    actions.setFrame({ heightAuto: !state.heightAuto });
  });

  bindSlider(els.focusX, (v, commit) => {
    if (commit) actions.setFrame({ focusX: v });
    else debouncedFrame({ focusX: v });
  });
  bindSlider(els.focusY, (v, commit) => {
    if (commit) actions.setFrame({ focusY: v });
    else debouncedFrame({ focusY: v });
  });

  let focusDragging = false;
  function updateFocusFromPointer(e) {
    if (state.heightAuto) return;
    const r = els.focusPad.getBoundingClientRect();
    const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    els.focusDot.style.left = `${(fx * 100).toFixed(1)}%`;
    els.focusDot.style.top = `${(fy * 100).toFixed(1)}%`;
    els.valFocus.textContent = `${fx.toFixed(2)}, ${fy.toFixed(2)}`;
    debouncedFrame({ focusX: Number(fx.toFixed(2)), focusY: Number(fy.toFixed(2)) });
  }
  els.focusPad.addEventListener('pointerdown', (e) => {
    if (state.heightAuto) return;
    focusDragging = true;
    els.focusPad.setPointerCapture(e.pointerId);
    updateFocusFromPointer(e);
  });
  els.focusPad.addEventListener('pointermove', (e) => {
    if (focusDragging) updateFocusFromPointer(e);
  });
  els.focusPad.addEventListener('pointerup', () => { focusDragging = false; });
  els.focusPad.addEventListener('pointercancel', () => { focusDragging = false; });

  // ---- Export & Footer ----

  els.exportLayerChips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-exp]');
    if (!btn) return;
    const key = btn.dataset.exp;
    const next = { ...state.exportModes, [key]: !state.exportModes[key] };
    if (!next.ascii && !next.flow) next[key] = true; // keep at least one active
    state.exportModes = next;
    sync();
  });

  els.fps.addEventListener('change', () => {
    state.fps = Number(els.fps.value);
  });

  els.btnExport.addEventListener('click', () => {
    if (state.exporting) actions.cancelExport();
    else actions.startExport();
  });
  els.btnSnapshot.addEventListener('click', () => actions.saveSnapshot());
  els.btnReset.addEventListener('click', () => {
    actions.resetDefaults();
    showToast('Reset to defaults');
  });
  els.btnCopyUrl.addEventListener('click', async () => {
    const msg = await actions.copyShareUrl();
    showToast(msg);
  });

  function sync() {
    els.app.classList.toggle('panel-hidden', state.panelHidden);
    els.btnPanel.textContent = state.panelHidden ? 'Show Panel' : 'Hide Panel';

    els.btnAscii.classList.toggle('active', state.mode === 'ascii');
    els.btnFlow.classList.toggle('active', state.mode === 'flow');
    els.btnCompare.classList.toggle('active', state.compareSource);
    els.compareImg.hidden = !state.compareSource;

    els.btnPlay.textContent = state.paused ? 'Play' : 'Pause';

    // Source
    els.srcName.textContent = state.imgSource.name || 'image';
    els.brandSub.textContent = state.imgSource.name || 'seamless ASCII strand loop';
    if (state.rawWidth && state.rawHeight) {
      els.srcDims.textContent = `${state.rawWidth}×${state.rawHeight}`;
    }
    if (state.thumbUrl && els.srcThumb.src !== state.thumbUrl) {
      els.srcThumb.src = state.thumbUrl;
    }
    renderRepoSelect();

    // Motion & Speed
    els.speed.value = String(state.speed);
    els.valSpeed.textContent = `${state.speed.toFixed(2)}×`;
    for (const btn of els.speedPresets.querySelectorAll('[data-speed]')) {
      btn.classList.toggle('active', Math.abs(Number(btn.dataset.speed) - state.speed) < 0.01);
    }
    els.loop.value = String(state.loop);
    els.valLoop.textContent = `${state.loop}s`;
    els.motionBadge.textContent = `${state.speed.toFixed(2)}× · ${state.loop}s`;

    els.amp.value = String(state.amp);
    els.valAmp.textContent = state.amp.toFixed(2);

    els.btnWindAuto.classList.toggle('active', state.windAuto);
    const windShown = Math.round(((state.windDeg % 360) + 360) % 360);
    els.wind.value = String(windShown);
    els.valWind.textContent = state.windAuto ? `auto ${windShown}°` : `${windShown}°`;
    const wr = (windShown * Math.PI) / 180;
    els.windNeedle.setAttribute('x2', (18 + 12 * Math.cos(wr)).toFixed(2));
    els.windNeedle.setAttribute('y2', (18 - 12 * Math.sin(wr)).toFixed(2));

    // Light & ASCII
    els.light.value = String(Math.round(state.lightDeg));
    els.valLight.textContent = `${Math.round(state.lightDeg)}°`;
    els.density.value = String(state.density);
    els.valDensity.textContent = `${state.density.toFixed(2)}×`;
    els.strandBadge.textContent = state.strandCount ? `${state.strandCount.toLocaleString()} strands` : '—';

    els.sat.value = String(state.sat);
    els.valSat.textContent = state.sat.toFixed(2);
    els.glyphBoost.value = String(state.glyphBoost);
    els.valGlyphBoost.textContent = state.glyphBoost.toFixed(2);
    els.highlightBoost.value = String(state.highlightBoost);
    els.valHighlightBoost.textContent = state.highlightBoost.toFixed(2);
    els.lift.value = String(state.lift);
    els.valLift.textContent = state.lift.toFixed(2);

    // Frame & Export
    els.width.value = String(state.width);
    els.height.value = String(state.height);
    els.height.disabled = state.heightAuto || state.exporting;
    els.btnHeightAuto.classList.toggle('active', state.heightAuto);
    els.resBadge.textContent = `${state.width}×${state.height}`;

    for (const btn of els.resPresets.querySelectorAll('[data-w]')) {
      const pw = Number(btn.dataset.w);
      const ph = btn.dataset.h === 'auto' ? null : Number(btn.dataset.h);
      const match = pw === state.width && (ph === null ? state.heightAuto : (!state.heightAuto && ph === state.height));
      btn.classList.toggle('active', match);
    }

    const cropDisabled = state.heightAuto || state.exporting;
    els.focusPad.classList.toggle('disabled', cropDisabled);
    els.focusX.disabled = cropDisabled;
    els.focusY.disabled = cropDisabled;
    els.focusX.value = String(state.focusX);
    els.focusY.value = String(state.focusY);
    els.focusDot.style.left = `${(state.focusX * 100).toFixed(1)}%`;
    els.focusDot.style.top = `${(state.focusY * 100).toFixed(1)}%`;
    els.valFocus.textContent = `${state.focusX.toFixed(2)}, ${state.focusY.toFixed(2)}`;

    for (const btn of els.exportLayerChips.querySelectorAll('[data-exp]')) {
      btn.classList.toggle('active', Boolean(state.exportModes[btn.dataset.exp]));
      btn.disabled = state.exporting;
    }
    els.fps.value = String(state.fps);

    // Disable rebuild inputs during export
    const lockIds = ['fileInput', 'repoImages', 'width', 'density', 'loop', 'fps'];
    for (const k of lockIds) els[k].disabled = state.exporting;
    els.btnHeightAuto.disabled = state.exporting;
  }

  function syncPhase(t, infoText) {
    els.phase.value = String(t);
    els.valPhase.textContent = `t=${t.toFixed(3)}`;
    if (infoText) els.hudInfo.textContent = infoText;
  }

  function syncExport({ active = false, progress = 0, text = '', files = [], error = '' }) {
    els.btnExport.textContent = active ? 'Cancel Export' : 'Export MP4';
    els.btnExport.classList.toggle('btn-primary', !active);
    els.btnExport.classList.toggle('btn-danger', active);
    els.btnSnapshot.disabled = active;

    const showBox = active || Boolean(text) || files.length > 0 || Boolean(error);
    els.exportProgress.hidden = !showBox;
    els.exportProgressFill.style.width = `${Math.round(progress * 100)}%`;
    els.exportProgressText.textContent = error || text;
    els.exportProgressText.style.color = error ? 'var(--danger)' : 'var(--text-secondary)';

    els.exportLinks.innerHTML = '';
    for (const f of files) {
      const a = document.createElement('a');
      a.className = 'export-link';
      a.href = `/${f.replace(/^\/+/, '')}`;
      a.download = f.split('/').pop();
      a.textContent = `↓ ${f.split('/').pop()}`;
      els.exportLinks.appendChild(a);
    }
    sync();
  }

  function setCompareSrc(url) {
    els.compareImg.src = url;
  }

  refreshRepoImages();
  sync();

  return { sync, syncPhase, syncExport, setCompareSrc, showToast, refreshRepoImages };
}
