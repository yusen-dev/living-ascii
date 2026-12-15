import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage } from '../src/transparency.js';

function row(mode, pixels, options = {}) {
  return [...coverage(pixels.flat(), pixels.length, 1, { mode, ...options })];
}

test('alpha preserves fractional opacity independently of colour', () => {
  assert.deepEqual(row('alpha', [[0,0,0,255], [0,0,0,63], [255,255,255,0]]), [255,63,0]);
});

test('mask multiplies luminance by opacity', () => {
  assert.deepEqual(row('mask', [[0,0,0,255], [128,128,128,255], [255,255,255,64]]), [0,128,64]);
});

test('black and white keys use opposite ends of the same ramp', () => {
  const samples = [0,16,18,20,255];
  for (const mode of ['black', 'white']) {
    const pixels = samples.map(x => [...Array(3).fill(mode === 'white' ? 255-x : x),255]);
    assert.deepEqual(row(mode, pixels), [0,0,128,255,255]);
    assert.deepEqual(row(mode, pixels, { softness: 0 }), [0,0,255,255,255]);
  }
});

test('sky keeps dark interiors and leaves empty columns clear', () => {
  const dark = [0,0,0,255], green = [30,80,0,255];
  const pixels = [dark,dark,green,dark,dark,dark].flat();
  assert.deepEqual([...coverage(pixels,2,3,{mode:'black',sky:true})], [0,0,255,0,255,0]);
  assert.deepEqual([...coverage(pixels,2,3,{mode:'black'})], [0,0,255,0,0,0]);
});

test('chroma suppresses grey haze only when requested', () => {
  const pixels = [[42,46,40,255], [20,40,4,255]];
  assert.deepEqual(row('black',pixels),[255,255]);
  assert.deepEqual(row('black',pixels,{chroma:15}),[0,255]);
});
