// Regression tests for the export overwrite bug: two distinct image names
// that sanitize to the same tag used to produce one out/<tag>.mp4, with the
// second export silently replacing the first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'living-ascii-out-'));
process.env.LIVING_ASCII_OUT = TMP;

const { safeTag, reserveOutFile } = await import('../server.mjs');

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const startServer = (t, port) => {
  const server = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    env: { ...process.env, PORT: String(port), LIVING_ASCII_OUT: TMP },
    stdio: 'ignore',
  });
  t.after(() => server.kill());
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    const tryFetch = () => fetch(`http://127.0.0.1:${port}/index.html`)
      .then((r) => (r.ok ? resolve(server) : setTimeout(tryFetch, 100)))
      .catch(() => setTimeout(tryFetch, 100));
    tryFetch();
  });
};

const makeFrames = (dir, color) => new Promise((resolve, reject) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  spawn(ffmpegPath, ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=64x64:d=1`, '-vf', 'fps=4', path.join(dir, 'f_%04d.png')])
    .on('close', (code) => (code === 0 ? resolve() : reject(new Error(`frame gen failed: ${code}`))));
});

const encodeOn = async (port, tag) => {
  const res = await fetch(`http://127.0.0.1:${port}/encode?tag=${tag}&fps=4`, { method: 'POST' });
  assert.equal(res.status, 200);
  return res.json();
};

const sha = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('distinct image names still collapse to one export tag', () => {
  // Documents why server-side collision handling is needed: the client
  // sanitizes "review meadow.png" and "review-meadow.png" to the same stem.
  assert.equal('review meadow'.replace(/[^a-z0-9_-]/gi, '-'), 'review-meadow'.replace(/[^a-z0-9_-]/gi, '-'));
  assert.equal(safeTag('review-meadow-ascii'), 'review-meadow-ascii');
});

test('reserveOutFile atomically claims a name no existing export has', () => {
  const first = reserveOutFile('unit-tag');
  assert.equal(path.basename(first), 'unit-tag.mp4');
  fs.writeFileSync(first, 'one');
  const second = reserveOutFile('unit-tag');
  assert.equal(path.basename(second), 'unit-tag-2.mp4');
  fs.writeFileSync(second, 'two');
  const third = reserveOutFile('unit-tag');
  assert.equal(path.basename(third), 'unit-tag-3.mp4');
  assert.equal(fs.readFileSync(first, 'utf8'), 'one');
  assert.equal(fs.readFileSync(second, 'utf8'), 'two');
});

test('a reserved name can never be claimed twice, even by another process', () => {
  // The reservation itself is the guard: once reserveOutFile returns a
  // name, that file exists, so a concurrent reserver gets EEXIST and moves
  // on to the next name - there is no check-then-write gap to lose.
  const held = reserveOutFile('race-tag');
  fs.writeFileSync(held, 'held');
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `process.env.LIVING_ASCII_OUT = ${JSON.stringify(TMP)};` +
    `const { reserveOutFile } = await import(${JSON.stringify(path.join(ROOT, 'server.mjs'))});` +
    'console.log(reserveOutFile("race-tag"));']);
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d; });
  return new Promise((resolve, reject) => {
    child.on('close', (code) => {
      try {
        assert.equal(code, 0);
        assert.equal(path.basename(stdout.trim()), 'race-tag-2.mp4');
        assert.equal(fs.readFileSync(held, 'utf8'), 'held');
        resolve();
      } catch (e) { reject(e); }
    });
  });
});

// End-to-end: encode two different frame sets under the same tag through the
// real server, and require both MP4s to survive.
test('two sequential exports with the same tag keep both files', async (t) => {
  const port = 15000 + Math.floor(Math.random() * 2000);
  await startServer(t, port);

  const tag = 'collide';
  const frames = path.join(TMP, tag);
  await makeFrames(frames, 'red');
  const res1 = await encodeOn(port, tag);
  assert.equal(res1.code, 0, res1.log);
  const file1 = res1.file;
  const abs1 = path.join(TMP, path.basename(file1));
  const sha1 = sha(abs1);

  await makeFrames(frames, 'blue');
  const res2 = await encodeOn(port, tag);
  assert.equal(res2.code, 0, res2.log);
  const abs2 = path.join(TMP, path.basename(res2.file));

  assert.notEqual(path.basename(res2.file), path.basename(file1), 'second export reused the first export\'s filename');
  assert.ok(fs.existsSync(abs1), 'first export is gone');
  assert.equal(sha(abs1), sha1, 'first export\'s bytes changed after the second export');
  assert.ok(fs.existsSync(abs2), 'second export missing');
  assert.notEqual(sha(abs2), sha1, 'second export did not encode the new frames');
});

// Two separate server processes sharing one output dir encode the same tag
// at the same time: both files must come out distinct and intact.
test('two concurrent server processes never clobber the same tag', async (t) => {
  const tag = 'twoproc';
  await makeFrames(path.join(TMP, tag), 'green');
  const portA = 17000 + Math.floor(Math.random() * 1500);
  const portB = portA + 1501;
  await Promise.all([startServer(t, portA), startServer(t, portB)]);
  const [a, b] = await Promise.all([encodeOn(portA, tag), encodeOn(portB, tag)]);
  assert.equal(a.code, 0, a.log);
  assert.equal(b.code, 0, b.log);
  const names = [path.basename(a.file), path.basename(b.file)].sort();
  assert.deepEqual(names, [`${tag}-2.mp4`, `${tag}.mp4`], 'concurrent exports claimed the same filename');
  for (const f of names) assert.ok(fs.statSync(path.join(TMP, f)).size > 0, `${f} is empty`);
});

// A failed encode must not leave a partial MP4 behind.
test('failed encode cleans up its reserved output', async (t) => {
  const port = 19000 + Math.floor(Math.random() * 1000);
  await startServer(t, port);
  const before = new Set(fs.readdirSync(TMP));
  const body = await encodeOn(port, 'no-such-frames');
  assert.notEqual(body.code, 0, 'encode without frames should fail');
  const left = fs.readdirSync(TMP).filter((f) => !before.has(f) && f.endsWith('.mp4'));
  assert.deepEqual(left, [], `partial output left behind: ${left.join(', ')}`);
});
