import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gestureSettings } from '../frontend/assets/js/config.js';
import { createCommandController } from '../frontend/assets/js/command-controller.js';
import { calibrateNeutral, interpret, measureHand } from '../frontend/assets/js/gesture-engine.js';

function hand(side, {
  pose = 'open', roll = 0, pitch = 0, pinchRatio, scale = 1, aspectRatio = 1, sideScore = 0.99,
} = {}) {
  const points = [[0, 0, 0], [-0.04, -0.03, 0], [-0.065, -0.05, 0], [-0.09, -0.065, 0], [-0.115, -0.08, 0]];
  const bases = [[-0.045, -0.10], [0, -0.12], [0.038, -0.113], [0.07, -0.097]];
  bases.forEach(([x, y], index) => {
    points.push([x, y, 0], [x, y - 0.03, 0]);
    if (pose === 'open' || (pose === 'index' && index === 0)) {
      points.push([x, y - 0.055, 0], [x, y - 0.08, 0]);
    } else {
      points.push([x, y - 0.03, 0.026], [x, y - 0.007, 0.026]);
    }
  });

  if (pinchRatio != null) {
    const [x, y, z] = points[8];
    points[4] = [x - pinchRatio * 0.12, y, z];
  }

  const rollRadians = roll * Math.PI / 180;
  const pitchRadians = pitch * Math.PI / 180;
  return {
    side, sideScore,
    landmarks: points.map(([x, y, z]) => {
      const pitchedY = y * Math.cos(pitchRadians) + z * Math.sin(pitchRadians);
      return {
        x: 0.5 + scale * (x * Math.cos(rollRadians) - pitchedY * Math.sin(rollRadians)),
        y: 0.6 + scale * aspectRatio * (x * Math.sin(rollRadians) + pitchedY * Math.cos(rollRadians)),
        z: scale * (-y * Math.sin(pitchRadians) + z * Math.cos(pitchRadians)),
      };
    }),
  };
}

const neutralHands = [hand('Left'), hand('Right', { pose: 'fist' })];
const gestureHands = [hand('Left', { roll: 30 }), neutralHands[1]];
const neutralObservation = interpret(neutralHands);
const gestureObservation = interpret(gestureHands);
const lossObservation = interpret([]);
const conflictObservation = interpret([gestureHands[0], hand('Right')]);

function confirmNeutral(controller) {
  controller.arm(0);
  controller.update(neutralObservation, 0);
  controller.update(neutralObservation, 125);
  assert.deepEqual(controller.update(neutralObservation, 250), { type: 'neutral' });
}

test('mide 21 puntos, ángulos, alcance y pinza normalizada a cualquier escala', () => {
  const native = hand('Right', { pinchRatio: 0.21, roll: 30, pitch: -15 });
  const resized = hand('Right', { pinchRatio: 0.21, roll: 30, pitch: -15, scale: 2, aspectRatio: 1.75 });
  assert.equal(native.landmarks.length, 21);
  const a = measureHand(native.landmarks);
  const b = measureHand(resized.landmarks, { aspectRatio: 1.75 });
  for (const result of [a, b]) {
    assert.ok(Math.abs(result.pinchRatio - 0.21) < 1e-8);
    assert.ok(Math.abs(result.inclination.roll - 30) < 1e-8);
    assert.ok(Math.abs(result.inclination.pitch + 15) < 1e-8);
    assert.deepEqual(Object.keys(result.fingers), ['thumb', 'index', 'middle', 'ring', 'pinky']);
    assert.equal(result.fingers.index.state, 'extended');
    assert.ok(result.fingers.index.angles.every((angle) => angle > 179.99));
    assert.equal(result.heuristicConfidence, 1);
  }
  assert.equal(measureHand([]), null);
  assert.equal(measureHand(Array(21).fill({ x: 0, y: 0 })), null);
  assert.equal(measureHand(Array(21)), null);
  const invalid = [...native.landmarks];
  invalid[5] = { x: NaN, y: 0, z: 0 };
  assert.equal(measureHand(invalid), null);
});

test('la lateralidad del modelo y la confianza geométrica se mantienen separadas', () => {
  const result = interpret([hand('Left', { sideScore: 0.4 }), neutralHands[1]]);
  assert.equal(result.kind, 'ambiguous');
  assert.deepEqual(result.hands[0].handedness, { side: 'Left', score: 0.4 });
  assert.equal(result.hands[0].geometry.heuristicConfidence, 1);
  assert.equal(interpret([hand('Right'), neutralHands[1]]).kind, 'ambiguous');
  assert.equal(interpret([neutralHands[0]]).kind, 'lost');
});

test('calibra una postura neutra válida y compara la inclinación relativa', () => {
  const tilted = [hand('Left', { roll: 28 }), neutralHands[1]];
  const neutral = calibrateNeutral(tilted);
  assert.ok(Math.abs(neutral.roll - 28) < 1e-8);
  assert.equal(interpret(tilted, { neutral }).kind, 'neutral');
  assert.equal(interpret([hand('Left', { roll: 52 }), neutralHands[1]], { neutral }).gesture, 'IZQUIERDA');
  assert.equal(calibrateNeutral([hand('Left'), hand('Right')]), null);
});

test('direcciones, zona muerta, histéresis direccional y umbrales ajustables', () => {
  for (const [direction, tilt] of [
    ['IZQUIERDA', { roll: 30 }], ['DERECHA', { roll: -30 }],
    ['ADELANTE', { pitch: -30 }], ['ATRÁS', { pitch: 30 }],
  ]) {
    assert.equal(interpret([hand('Left', tilt), neutralHands[1]]).gesture, direction);
  }
  const near = [hand('Left', { roll: 16 }), neutralHands[1]];
  assert.equal(interpret(near).kind, 'neutral');
  assert.equal(interpret(near, { previous: 'IZQUIERDA' }).gesture, 'IZQUIERDA');
  assert.equal(interpret(near, { previous: 'DERECHA' }).kind, 'neutral');
  assert.equal(interpret(near, { settings: { ...gestureSettings, tiltEnterDegrees: 15 } }).gesture, 'IZQUIERDA');
  assert.equal(interpret([hand('Left', { roll: 10 }), neutralHands[1]], { previous: 'IZQUIERDA' }).kind, 'neutral');
  assert.equal(interpret([hand('Left', { roll: 30, pitch: 30 }), neutralHands[1]]).kind, 'ambiguous');
});

test('distingue pinza, índice y palma, y arbitra conflictos', () => {
  const pinch = (pinchRatio) => [neutralHands[0], hand('Right', { pinchRatio })];
  assert.equal(interpret(pinch(0.20)).gesture, 'PINZA');
  assert.equal(interpret(pinch(0.30)).gesture, 'PALMA');
  assert.equal(interpret(pinch(0.30), { previous: 'PINZA' }).gesture, 'PINZA');
  assert.equal(interpret(pinch(0.40), { previous: 'PINZA' }).gesture, 'PALMA');
  assert.equal(interpret([neutralHands[0], hand('Right', { pose: 'index' })]).gesture, 'ÍNDICE');
  assert.equal(interpret(neutralHands).kind, 'neutral');
  assert.equal(conflictObservation.kind, 'ambiguous');
});

test('inicia desarmado, confirma a 250 ms y no emite por fotograma', () => {
  const controller = createCommandController();
  assert.equal(controller.armed, false);
  assert.equal(controller.sendingEnabled, false);
  assert.equal(controller.update(gestureObservation, 0), null);
  confirmNeutral(controller);
  assert.equal(controller.update(gestureObservation, 260), null);
  assert.equal(controller.update(gestureObservation, 385), null);
  assert.equal(controller.update(gestureObservation, 509), null);
  assert.deepEqual(controller.update(gestureObservation, 510), { type: 'gesture', gesture: 'IZQUIERDA' });
  assert.equal(controller.update(gestureObservation, 565), null);
  controller.update(neutralObservation, 570);
  controller.update(neutralObservation, 695);
  assert.deepEqual(controller.update(neutralObservation, 820), { type: 'neutral' });
  controller.update(gestureObservation, 825);
  controller.update(gestureObservation, 950);
  assert.deepEqual(controller.update(gestureObservation, 1075), { type: 'gesture', gesture: 'IZQUIERDA' });
});

test('pérdida y ambigüedad comparten 200 ms y no permiten reanudación automática', () => {
  const controller = createCommandController();
  confirmNeutral(controller);
  controller.update(lossObservation, 300);
  controller.update(conflictObservation, 410);
  assert.equal(controller.tick(499), null);
  assert.equal(controller.update(neutralObservation, 500).type, 'stop');
  assert.equal(controller.armed, false);
  assert.equal(controller.update(neutralObservation, 600), null);
  assert.equal(controller.update(gestureObservation, 601), null);
  assert.equal(controller.armed, false);
  controller.arm(620);
  controller.update(gestureObservation, 630);
  controller.update(gestureObservation, 755);
  assert.equal(controller.update(gestureObservation, 880), null);
  assert.equal(controller.needsNeutral, true);
});

test('un problema breve reinicia la confirmación y el reloj detecta video congelado', () => {
  const controller = createCommandController();
  confirmNeutral(controller);
  controller.update(gestureObservation, 260);
  controller.update(lossObservation, 380);
  controller.update(gestureObservation, 450);
  assert.equal(controller.update(gestureObservation, 510), null);
  assert.equal(controller.tick(709), null);
  assert.deepEqual(controller.tick(710), { type: 'stop', reason: 'Sin fotogramas nuevos' });
});

test('ambos puños y STOP manual interrumpen de inmediato aunque la lateralidad sea ambigua', () => {
  const fists = interpret([hand('Right', { pose: 'fist', sideScore: 0.2 }), neutralHands[1]]);
  assert.equal(fists.kind, 'stop');
  const controller = createCommandController();
  confirmNeutral(controller);
  controller.update(gestureObservation, 260);
  assert.deepEqual(controller.update(fists, 261), { type: 'stop', reason: 'Ambos puños' });
  assert.equal(controller.update(fists, 262), null);
  controller.arm(300);
  assert.deepEqual(controller.stop('BOTÓN'), { type: 'stop', reason: 'BOTÓN' });
  assert.equal(controller.armed, false);
});

test('cada gesto de la tabla llega una vez al controlador a partir de landmarks', async (context) => {
  for (const [name, hands] of [
    ['IZQUIERDA', [hand('Left', { roll: 30 }), neutralHands[1]]],
    ['DERECHA', [hand('Left', { roll: -30 }), neutralHands[1]]],
    ['ADELANTE', [hand('Left', { pitch: -30 }), neutralHands[1]]],
    ['ATRÁS', [hand('Left', { pitch: 30 }), neutralHands[1]]],
    ['PINZA', [neutralHands[0], hand('Right', { pinchRatio: 0.2 })]],
    ['ÍNDICE', [neutralHands[0], hand('Right', { pose: 'index' })]],
    ['PALMA', [neutralHands[0], hand('Right')]],
  ]) {
    await context.test(name, () => {
      const controller = createCommandController();
      confirmNeutral(controller);
      const feed = (time) => controller.update(interpret(hands, { previous: controller.previous }), time);
      assert.equal(feed(300), null);
      assert.equal(feed(425), null);
      assert.equal(feed(549), null);
      assert.deepEqual(feed(550), { type: 'gesture', gesture: name });
      assert.equal(feed(620), null);
      assert.equal(controller.sendingEnabled, false);
    });
  }
});
