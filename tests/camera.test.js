import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCamera } from '../frontend/assets/js/camera.js';

function stubGlobal(context, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else delete globalThis[key];
  });
}

class TestVideo extends EventTarget {
  readyState = 0;
  videoWidth = 640;
  videoHeight = 480;
  srcObject = null;
  played = 0;
  paused = 0;

  async play() { this.played++; }
  pause() { this.paused++; }
}

function fixture(context) {
  const video = new TestVideo();
  const points = [];
  const lines = [];
  let tracksStopped = 0;
  const drawing = {
    clearRect() {},
    beginPath() {},
    stroke() {},
    fill() {},
    moveTo() {},
    lineTo(x, y) { lines.push([x, y]); },
    arc(x, y) { points.push([x, y]); },
  };
  const canvas = { width: 0, height: 0, getContext: () => drawing };
  const track = Object.assign(new EventTarget(), { stop() { tracksStopped++; } });
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  let releasePermission;
  const pendingPermission = new Promise((resolve) => { releasePermission = () => resolve(stream); });
  stubGlobal(context, 'HTMLMediaElement', { HAVE_METADATA: 1 });
  stubGlobal(context, 'navigator', {
    mediaDevices: { getUserMedia(constraints) {
      assert.deepEqual(constraints, { video: true, audio: false });
      return pendingPermission;
    } },
  });
  const controller = new AbortController();
  const camera = createCamera(video, canvas, () => {});
  return { video, canvas, controller, camera, releasePermission, points, lines, tracksStopped: () => tracksStopped };
}

test('captura espera metadatos, dibuja 21 puntos por mano y libera los recursos', async (context) => {
  const { video, canvas, controller, camera, releasePermission, points, lines, tracksStopped } = fixture(context);
  const opening = camera.open(controller.signal);
  releasePermission();
  await Promise.resolve();
  assert.equal(video.played, 0);
  video.readyState = 1;
  video.dispatchEvent(new Event('loadedmetadata'));
  await opening;
  assert.equal(video.played, 1);
  assert.deepEqual([canvas.width, canvas.height], [640, 480]);

  const landmarks = Array.from({ length: 21 }, (_, index) => ({ x: index / 40, y: 0.25 }));
  camera.setHands([
    { side: 'Left', landmarks },
    { side: 'Right', landmarks },
  ], [{ start: 0, end: 20 }]);
  assert.equal(points.length, 42);
  assert.deepEqual(points[20], [320, 120]);
  assert.deepEqual(lines, [[320, 120], [320, 120]]);

  controller.abort();
  camera.close();
  assert.equal(tracksStopped(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(video.paused, 1);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
});

test('STOP durante la solicitud de permiso libera la captura si llega tarde', async (context) => {
  const { video, controller, camera, releasePermission, tracksStopped } = fixture(context);
  const opening = camera.open(controller.signal);
  controller.abort();
  camera.close();
  releasePermission();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(tracksStopped(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(video.played, 0);
});

test('STOP durante la espera de metadatos cancela la apertura sin reproducir video', async (context) => {
  const { video, controller, camera, releasePermission, tracksStopped } = fixture(context);
  const opening = camera.open(controller.signal);
  releasePermission();
  await Promise.resolve();
  controller.abort();
  camera.close();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.equal(tracksStopped(), 1);
  assert.equal(video.srcObject, null);
  assert.equal(video.played, 0);
});
