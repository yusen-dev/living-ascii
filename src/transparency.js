import * as THREE from 'three';

// Color keys use distance in 8-bit sRGB. An optional chroma floor also
// rejects neutral haze. Never apply color keys to explicit alpha or masks.
export function coverage(pixels, width, height, {
  mode, threshold = 16, softness = 4, chroma = 0, sky = false,
}) {
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0; i < out.length; i++) {
    const j = i * 4;
    const r = pixels[j], g = pixels[j + 1], b = pixels[j + 2], a = pixels[j + 3];
    if (mode === 'alpha') out[i] = a;
    else if (mode === 'mask') out[i] = a * (0.2126*r + 0.7152*g + 0.0722*b) / 255;
    else {
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
      const distance = mode === 'white' ? 255 - lo : hi;
      const delta = distance - threshold;
      const weight = softness ? Math.max(0, Math.min(1, delta / softness)) : Number(delta > 0);
      out[i] = hi - lo < chroma ? 0 : a * weight;
    }
  }
  if (sky && (mode === 'black' || mode === 'white')) protectInterior(out, pixels, width, height);
  return new Uint8Array(out.buffer);
}

// Optional for landscapes only. Find sustained foreground in each column,
// then preserve source opacity below it, including shadows the key matches.
// Keep isolated tips above the boundary. Never clip the animated output.
function protectInterior(out, pixels, w, h) {
  const span = Math.max(1, Math.round(h / 94));
  const need = Math.ceil(span * 0.7);
  const radius = Math.round(w / 110);
  // A lone JPEG speck can light a whole glyph. Require two nearby
  // samples of support, keeping even narrow continuous lines.
  const source = out.slice();
  for (let y = 1; y < h-1; y++) {
    for (let i = y*w + 1; i < (y+1)*w-1; i++) {
      if (!source[i] || (source[i-1] && source[i+1])) continue;
      let count = 0;
      for (let row = i-w; row <= i+w; row += w) {
        for (let k = row-1; k <= row+1; k++) if (source[k]) count++;
      }
      if (count < 3) out[i] = 0;
    }
  }
  const first = new Uint32Array(w).fill(h);
  for (let x = 0; x < w; x++) {
    let hits = 0;
    for (let y = 0; y < h; y++) {
      if (out[y*w+x] >= 128) hits++;
      if (y >= span && out[(y-span)*w+x] >= 128) hits--;
      if (hits >= need) { first[x] = y - need + 1; break; }
    }
  }
  for (let x = 0; x < w; x++) {
    const band = first.slice(Math.max(0, x-radius), x+radius+1).sort();
    const top = band[Math.floor(band.length * 0.54)];
    for (let i = top*w+x; i < out.length; i += w) out[i] = pixels[4*i+3];
  }
}

export function makeMatte(image, options) {
  const { width, height } = image;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const data = coverage(ctx.getImageData(0, 0, width, height).data, width, height, options);
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat);
  texture.flipY = true;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
