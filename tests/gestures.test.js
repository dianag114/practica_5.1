import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultSensitivity, gestureSettings, sensitivity } from '../frontend/assets/js/config.js';
import { createCommandController } from '../frontend/assets/js/command-controller.js';
import { averageNeutral, calibrateNeutral, interpret, measureHand, stableNeutral } from '../frontend/assets/js/gesture-engine.js';
import { movementTarget } from '../frontend/assets/js/simulator.js';

function hand(side, {
  pose = 'open', roll = 0, pitch = 0, pinchRatio, scale = 1, aspectRatio = 1, sideScore = 0.99, shiftX = 0, shiftY = 0,
} = {}) {
  const points = [[0, 0, 0], [-0.04, -0.03, 0], [-0.065, -0.05, 0], [-0.09, -0.065, 0], [-0.115, -0.08, 0]];
  const bases = [[-0.045, -0.10], [0, -0.12], [0.038, -0.113], [0.07, -0.097]];
  bases.forEach(([x, y], index) => {
    points.push([x, y, 0], [x, y - 0.03, 0]);
    if (pose === 'open' || (pose === 'index' && index === 0)) {
      points.push([x, y - 0.055, 0], [x, y - 0.08, 0]);
    } else if (pose === 'pinch' && index === 0) {
      points.push([x - 0.02, y - 0.034, 0.017], [x - 0.045, y - 0.023, 0.023]);
    } else {
      points.push([x, y - 0.03, 0.026], [x, y + 0.007, 0.026]);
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
        x: 0.5 + shiftX + scale * (x * Math.cos(rollRadians) - pitchedY * Math.sin(rollRadians)),
        y: 0.6 + shiftY + scale * aspectRatio * (x * Math.sin(rollRadians) + pitchedY * Math.cos(rollRadians)),
        z: scale * (-y * Math.sin(pitchRadians) + z * Math.cos(pitchRadians)),
      };
    }),
  };
}

const neutralHands = [hand('Left'), hand('Right')];
const neutral = calibrateNeutral(neutralHands);
const gestureHands = [hand('Left', { roll: 30 }), neutralHands[1]];
const observe = (hands, options = {}) => interpret(hands, { neutral, ...options });
const neutralObservation = observe(neutralHands);
const gestureObservation = observe(gestureHands);
const lossObservation = observe([]);
const conflictObservation = observe([gestureHands[0], hand('Right', { roll: -30 })]);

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
  const result = observe([hand('Left', { sideScore: 0.4 }), neutralHands[1]]);
  assert.equal(result.kind, 'ambiguous');
  assert.deepEqual(result.hands[0].handedness, { side: 'Left', score: 0.4 });
  assert.equal(result.hands[0].geometry.heuristicConfidence, 1);
  assert.equal(observe([hand('Right'), neutralHands[1]]).kind, 'ambiguous');
  assert.equal(interpret([neutralHands[0]]).kind, 'calibration');
});

test('calibra el ángulo de una o ambas palmas abiertas', () => {
  const tilted = [hand('Left', { roll: 28 }), neutralHands[1]];
  const calibration = calibrateNeutral(tilted);
  assert.ok(Math.abs(calibration.left.roll - 28) < 1e-8);
  assert.equal(observe(tilted, { neutral: calibration }).kind, 'neutral');
  assert.equal(observe([hand('Left', { roll: 52 }), neutralHands[1]], { neutral: calibration }).gesture, 'ORUGAS_IZQUIERDA');
  assert.equal(calibrateNeutral([hand('Left'), hand('Right', { pose: 'fist' })]), null);
  assert.ok(calibrateNeutral([hand('Left')]).left);
  assert.equal(calibrateNeutral([]), null);
  assert.equal(interpret(neutralHands).kind, 'calibration');
});

test('la calibración promedia cuadros estables y reinicia ante desplazamientos', () => {
  const near = calibrateNeutral([hand('Left', { shiftX: 0.008 }), neutralHands[1]]);
  const far = calibrateNeutral(gestureHands);
  assert.equal(stableNeutral(neutral, near), true);
  assert.equal(stableNeutral(neutral, far), false);
  const average = averageNeutral([neutral, near]);
  assert.ok(Math.abs(average.left.x - neutral.left.x - 0.004) < 1e-8);
});

test('Muy alta reconoce inclinaciones pequeñas y aplica zona muerta e histéresis', () => {
  const small = [hand('Left', { roll: 16 }), neutralHands[1]];
  assert.equal(observe(small).gesture, 'ORUGAS_IZQUIERDA');
  assert.equal(observe(small, { profile: sensitivity.normal }).kind, 'neutral');
  const near = [hand('Left', { roll: 10 }), neutralHands[1]];
  assert.equal(observe(near).kind, 'neutral');
  assert.equal(observe(near, { previous: 'ORUGAS_IZQUIERDA' }).gesture, 'ORUGAS_IZQUIERDA');
  assert.equal(observe(near, { previous: 'ORUGAS_DERECHA' }).kind, 'neutral');
  assert.equal(observe([hand('Left', { shiftX: 0.1, shiftY: 0.1 })]).kind, 'neutral');
  assert.equal(observe([hand('Right', { shiftX: -0.1, shiftY: -0.1 })]).kind, 'neutral');
  assert.equal(observe([hand('Left', { sideScore: 0.51 }), hand('Right', { sideScore: 0.52 })]).kind, 'neutral');
});

test('pinza, índice y conflictos respetan la separación entre manos', () => {
  const pinch = (pinchRatio) => [hand('Right', { pose: 'pinch', pinchRatio })];
  assert.equal(observe(pinch(0.24)).gesture, 'EXCAVAR');
  assert.equal(observe(pinch(0.40)).kind, 'neutral');
  assert.equal(observe(pinch(0.40), { previous: 'EXCAVAR' }).gesture, 'EXCAVAR');
  assert.equal(observe(pinch(0.50), { previous: 'EXCAVAR' }).kind, 'neutral');
  assert.equal(observe([hand('Left', { pose: 'pinch', pinchRatio: 0.24 })]).kind, 'neutral');
  assert.equal(observe([hand('Right', { pose: 'fist', pinchRatio: 0.18 })]).kind, 'stop');
  assert.equal(observe([neutralHands[0], hand('Right', { pose: 'index' })]).gesture, 'DESCARGAR');
  assert.equal(observe([hand('Right', { pose: 'index', roll: 180 })]).kind, 'neutral');
  assert.equal(observe([hand('Left', { pose: 'index', roll: 90 })]).kind, 'neutral');
  assert.equal(observe(neutralHands).kind, 'neutral');
  assert.equal(conflictObservation.kind, 'ambiguous');
});

test('inicia desarmado, confirma a 250 ms y no emite por fotograma', () => {
  const controller = createCommandController({ confirmMs: 250 });
  assert.equal(controller.armed, false);
  assert.equal(controller.sendingEnabled, false);
  assert.equal(controller.update(gestureObservation, 0), null);
  confirmNeutral(controller);
  assert.equal(controller.update(gestureObservation, 260), null);
  assert.equal(controller.update(gestureObservation, 385), null);
  assert.equal(controller.update(gestureObservation, 509), null);
  assert.deepEqual(controller.update(gestureObservation, 510), { type: 'gesture', gesture: 'ORUGAS_IZQUIERDA' });
  assert.equal(controller.update(gestureObservation, 565), null);
  controller.update(neutralObservation, 570);
  controller.update(neutralObservation, 695);
  assert.deepEqual(controller.update(neutralObservation, 820), { type: 'neutral' });
  controller.update(gestureObservation, 825);
  controller.update(gestureObservation, 950);
  assert.deepEqual(controller.update(gestureObservation, 1075), { type: 'gesture', gesture: 'ORUGAS_IZQUIERDA' });
});

test('pérdida y ambigüedad comparten 200 ms y no permiten reanudación automática', () => {
  const controller = createCommandController({ confirmMs: 250 });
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
  const controller = createCommandController({ confirmMs: 250 });
  confirmNeutral(controller);
  controller.update(gestureObservation, 260);
  controller.update(lossObservation, 380);
  controller.update(gestureObservation, 450);
  assert.equal(controller.update(gestureObservation, 510), null);
  assert.equal(controller.tick(709), null);
  assert.deepEqual(controller.tick(710), { type: 'stop', reason: 'Sin fotogramas nuevos' });
});

test('el puño de cualquier mano y STOP manual interrumpen de inmediato', () => {
  const rightFist = hand('Right', { pose: 'fist', sideScore: 0.2 });
  const leftFist = hand('Left', { pose: 'fist' });
  const fist = observe([gestureHands[0], rightFist]);
  assert.equal(fist.kind, 'stop');
  assert.equal(observe([leftFist]).kind, 'stop');
  assert.equal(observe([rightFist]).kind, 'stop');
  assert.equal(observe([rightFist, leftFist]).reason, 'Ambos puños');
  const controller = createCommandController({ confirmMs: 250 });
  confirmNeutral(controller);
  controller.update(gestureObservation, 260);
  assert.deepEqual(controller.update(fist, 261), { type: 'stop', reason: 'Puño cerrado' });
  assert.equal(controller.update(fist, 262), null);
  controller.arm(300);
  assert.deepEqual(controller.stop('BOTÓN'), { type: 'stop', reason: 'BOTÓN' });
  assert.equal(controller.armed, false);
});

test('los ocho movimientos llegan al controlador con una mano y el perfil Muy alta', async (context) => {
  const { confirmMs } = sensitivity[defaultSensitivity];
  for (const [name, hands] of [
    ['ORUGAS_IZQUIERDA', [hand('Left', { roll: 30 })]],
    ['ORUGAS_DERECHA', [hand('Left', { roll: -30 })]],
    ['ADELANTE', [hand('Left', { pose: 'index' })]],
    ['ATRÁS', [hand('Left', { pose: 'index', roll: 180 })]],
    ['TORRETA_IZQUIERDA', [hand('Right', { roll: 30 })]],
    ['TORRETA_DERECHA', [hand('Right', { roll: -30 })]],
    ['EXCAVAR', [hand('Right', { pose: 'pinch', pinchRatio: 0.24 })]],
    ['DESCARGAR', [hand('Right', { pose: 'index' })]],
  ]) {
    await context.test(name, () => {
      const controller = createCommandController({ confirmMs });
      const palm = [hand(hands[0].side)];
      const neutral = calibrateNeutral(palm);
      const neutralObservation = interpret(palm, { neutral });
      controller.arm(0);
      controller.update(neutralObservation, 0);
      assert.deepEqual(controller.update(neutralObservation, confirmMs), { type: 'neutral' });
      const feed = (time) => controller.update(observe(hands, { previous: controller.previous }), time);
      assert.equal(feed(confirmMs + 5), null);
      assert.equal(feed(confirmMs * 2 + 4), null);
      assert.deepEqual(feed(confirmMs * 2 + 5), { type: 'gesture', gesture: name });
      assert.equal(feed(confirmMs * 2 + 80), null);
      assert.equal(controller.sendingEnabled, false);
    });
  }
});

test('el simulador separa la rotación de orugas de la torreta y traduce avance y reversa', () => {
  const pose = { x: 260, y: 120, heading: 0, turret: 0, reach: 0, bucket: 0 };
  assert.deepEqual(movementTarget(pose, 'ADELANTE'), { ...pose, y: 89 });
  assert.deepEqual(movementTarget(pose, 'ATRÁS'), { ...pose, y: 151 });
  const steering = movementTarget(pose, 'ORUGAS_DERECHA');
  assert.ok(steering.heading > 0);
  assert.equal(steering.turret, 0);
  const turret = movementTarget(pose, 'TORRETA_IZQUIERDA');
  assert.ok(turret.turret < 0);
  assert.equal(turret.heading, 0);
  assert.equal(movementTarget(pose, 'INVENTADO'), null);
});


test('una sola mano permite calibrar y ejecutar su movimiento automático', () => {
  const left = calibrateNeutral([hand('Left')]);
  assert.ok(left.left);
  assert.equal(left.right, undefined);
  assert.equal(interpret([hand('Left', { pose: 'index' })], { neutral: left }).gesture, 'ADELANTE');
  assert.equal(interpret([hand('Right')], { neutral: left }).kind, 'lost');

  const right = calibrateNeutral([hand('Right')]);
  assert.ok(right.right);
  assert.equal(interpret([hand('Right', { pose: 'pinch', pinchRatio: 0.24 })], { neutral: right }).gesture, 'EXCAVAR');
  assert.equal(interpret([hand('Right', { pose: 'fist' })], { neutral: right }).kind, 'stop');
});

test('elegir una función admite la misma mano y conserva su postura calibrada', () => {
  const palm = hand('Left', { sideScore: 0.2 });
  const neutral = calibrateNeutral([palm], { mode: 'orugas' });
  assert.ok(neutral.single);
  const up = [hand('Left', { pose: 'index', sideScore: 0.2 })];
  assert.equal(interpret(up, { neutral, mode: 'orugas' }).gesture, 'ADELANTE');
  assert.equal(interpret(up, { neutral, mode: 'mecanismos' }).gesture, 'DESCARGAR');
  assert.equal(interpret([palm, hand('Right')], { neutral, mode: 'orugas' }).kind, 'ambiguous');
});

test('perder la mano que ejecutó el gesto desarma aunque la otra siga visible', () => {
  const controller = createCommandController({ confirmMs: 250 });
  confirmNeutral(controller);
  controller.update(gestureObservation, 260);
  controller.update(gestureObservation, 385);
  controller.update(gestureObservation, 510);
  assert.equal(controller.activeGesture, 'ORUGAS_IZQUIERDA');

  const trackOtherHand = () => observe([hand('Right')], { active: controller.activeGesture });
  assert.equal(trackOtherHand().kind, 'lost');
  controller.update(trackOtherHand(), 530);
  controller.update(trackOtherHand(), 640);
  assert.deepEqual(controller.update(trackOtherHand(), 730), {
    type: 'stop', reason: 'Se perdió la mano que controlaba el movimiento',
  });
});
