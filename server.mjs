// Local server: serves the page, receives rendered PNG frames, and encodes
// them into an MP4 with the bundled ffmpeg once a loop is complete.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.LIVING_ASCII_OUT || path.join(ROOT, 'out');
const PORT = Number(process.env.PORT || 5177);
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4',
};

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

const safeTag = (t) => (t || 'loop').replace(/[^a-z0-9_-]/gi, '');

// Never overwrite a finished export. Distinct image names can sanitize to
// the same tag ("review meadow.png" and "review-meadow.png" both become
// "review-meadow"), so a fixed out/<tag>.mp4 target silently replaces an
// earlier export. Atomically reserve the first free name instead:
// <tag>.mp4, then <tag>-2.mp4, <tag>-3.mp4, ... 'wx' fails with EEXIST if
// the name is taken, so another export that claims a name between selection
// and encoding can never steal it. The actual path is returned to the
// client. Exports of the same tag still share one frames dir, so concurrent
// same-tag exports can interleave frames; that isolation is out of scope.
function reserveOutFile(tag) {
  fs.mkdirSync(OUT, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(OUT, `${tag}${n === 1 ? '' : `-${n}`}.mp4`);
    try {
      fs.closeSync(fs.openSync(file, 'wx'));
      return file;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

function encode(tag, fps) {
  const file = reserveOutFile(tag);
  const args = ['-y', '-framerate', String(fps), '-i', path.join(OUT, tag, 'f_%04d.png'),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file];
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath, args);
    let log = '';
    p.stderr.on('data', (d) => { log += d; });
    p.on('close', (code) => {
      // Don't leave a partial MP4 behind when encoding fails.
      if (code !== 0) { try { fs.unlinkSync(file); } catch {} }
      resolve({ code, file: path.relative(ROOT, file), log: log.slice(-800) });
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === 'POST' && url.pathname === '/frame') {
      const dir = path.join(OUT, safeTag(url.searchParams.get('tag')));
      const i = Number(url.searchParams.get('i'));
      if (i === 0) fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `f_${String(i).padStart(4, '0')}.png`), await readBody(req));
      res.end('ok');
      return;
    }
    if (req.method === 'POST' && url.pathname === '/encode') {
      const result = await encode(safeTag(url.searchParams.get('tag')), Number(url.searchParams.get('fps') || 30));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result));
      return;
    }
    let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!p) p = 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404; res.end('not found'); return;
    }
    res.setHeader('content-type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.statusCode = 500; res.end(String(e));
  }
});

// Only listen when run directly, so tests can import the helpers above.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, '127.0.0.1', () => console.log(`living-ascii → http://localhost:${PORT}`));
}

export { safeTag, reserveOutFile };
