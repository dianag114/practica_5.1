import { defaultSensitivity, gestureSettings, sensitivity } from './config.js';

const fingers = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};
const longFingers = ['index', 'middle', 'ring', 'pinky'];
const degrees = 180 / Math.PI;
const steering = Object.freeze({ left: 'ORUGAS_IZQUIERDA', right: 'ORUGAS_DERECHA', up: 'ADELANTE', down: 'ATRÁS' });
const mechanisms = Object.freeze({ left: 'TORRETA_IZQUIERDA', right: 'TORRETA_DERECHA', up: 'DESCARGAR', down: 'EXCAVAR' });

function vector(from, to) {
  return { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
}

function length({ x, y, z }) {
  return Math.hypot(x, y, z);
}

function jointAngle(a, b, c) {
  const first = vector(b, a);
  const second = vector(b, c);
  const denominator = length(first) * length(second);
  if (!denominator) return null;
  const cosine = (first.x * second.x + first.y * second.y + first.z * second.z) / denominator;
  return Math.acos(Math.max(-1, Math.min(1, cosine))) * degrees;
}

function fingerGeometry([base, joint, distal, tip], settings) {
  const angles = [jointAngle(base, joint, distal), jointAngle(joint, distal, tip)];
  const chain = length(vector(base, joint)) + length(vector(joint, distal)) + length(vector(distal, tip));
  const reach = chain ? length(vector(base, tip)) / chain : null;
  let state = 'uncertain';
  if (reach !== null && angles.every((angle) => angle !== null)) {
    if (angles.every((angle) => angle >= settings.extendedAngle) && reach >= settings.extendedReach) {
      state = 'extended';
    } else if (angles.some((angle) => angle <= settings.flexedAngle) && reach <= settings.flexedReach) {
      state = 'flexed';
    }
  }
  return { angles, reach, state };
}

export function measureHand(landmarks, { aspectRatio = 1, settings = gestureSettings } = {}) {
  if (!Array.isArray(landmarks) || landmarks.length !== 21 ||
      !Number.isFinite(aspectRatio) || aspectRatio <= 0) return null;

  // MediaPipe expresa z en una escala comparable con x. Convertimos y a esa escala.
  const points = Array.from(landmarks, (point) => point && ({
    x: point.x, y: point.y / aspectRatio, z: point.z ?? 0,
  }));
  if (points.some((point) => !point || !Object.values(point).every(Number.isFinite))) return null;

  const palm = vector(points[0], points[9]);
  const palmLength = length(palm);
  if (palmLength < settings.minPalmLength) return null;

  const digits = Object.fromEntries(Object.entries(fingers).map(([name, indices]) => [
    name, fingerGeometry(indices.map((index) => points[index]), settings),
  ]));
  const states = longFingers.map((name) => digits[name].state);
  const extended = states.filter((state) => state === 'extended').length;
  const flexed = states.filter((state) => state === 'flexed').length;
  return {
    palmLength,
    center: {
      x: (points[0].x + points[9].x) / 2,
      y: (points[0].y + points[9].y) / 2,
    },
    inclination: {
      roll: Math.atan2(palm.x, -palm.y) * degrees,
      pitch: Math.atan2(palm.z, Math.hypot(palm.x, palm.y)) * degrees,
    },
    pinchRatio: length(vector(points[4], points[8])) / palmLength,
    fingers: digits,
    fist: flexed >= 3 && extended === 0,
    open: extended >= 3,
    indexOnly: states[0] === 'extended' && extended === 1 && flexed >= 2,
    heuristicConfidence: states.filter((state) => state !== 'uncertain').length / states.length,
  };
}

function measureHands(hands, options) {
  return hands.map(({ landmarks, side, sideScore }) => ({
    handedness: { side, score: sideScore },
    geometry: measureHand(landmarks, options),
  }));
}

function bySide(measured, side, settings) {
  return measured.find(({ handedness }) =>
    handedness.side === side && handedness.score >= settings.minHandednessScore)?.geometry;
}

function controlHands(measured, settings, mode) {
  if (measured.some(({ geometry }) => !geometry)) return null;
  if (mode !== 'auto') return measured.length === 1 ? { single: measured[0].geometry } : null;

  const left = bySide(measured, 'Left', settings);
  const right = bySide(measured, 'Right', settings);
  if (Number(Boolean(left)) + Number(Boolean(right)) !== measured.length) return null;
  return Object.fromEntries([['left', left], ['right', right]].filter(([, hand]) => hand));
}

function neutralHand({ center, palmLength, inclination }) {
  return { ...center, palmLength, roll: inclination.roll };
}

export function calibrateNeutral(hands, { aspectRatio = 1, settings = gestureSettings, mode = 'auto' } = {}) {
  if (hands.length < 1 || hands.length > 2) return null;
  const tracked = controlHands(measureHands(hands, { aspectRatio, settings }), settings, mode);
  if (!tracked) return null;
  const entries = Object.entries(tracked);
  if (!entries.every(([side, hand]) => hand.open || (side === 'right' && hands.length === 2 && hand.fist))) return null;
  return Object.fromEntries(entries.map(([side, hand]) => [side, neutralHand(hand)]));
}

export function stableNeutral(reference, sample) {
  const sides = Object.keys(reference);
  return sides.length === Object.keys(sample).length && sides.every((side) => {
    const first = reference[side];
    const next = sample[side];
    return next && Math.hypot(first.x - next.x, first.y - next.y) <= first.palmLength * 0.15 &&
      Math.abs(relativeRoll(next.roll, first.roll)) <= 8;
  });
}

export function averageNeutral(samples) {
  const mean = (side, axis) => samples.reduce((sum, sample) => sum + sample[side][axis], 0) / samples.length;
  return Object.fromEntries(Object.keys(samples[0]).map((side) => [side, {
    x: mean(side, 'x'),
    y: mean(side, 'y'),
    palmLength: mean(side, 'palmLength'),
    roll: samples[0][side].roll + samples.reduce((sum, sample) =>
      sum + relativeRoll(sample[side].roll, samples[0][side].roll), 0) / samples.length,
  }]));
}

function relativeRoll(roll, neutralRoll) {
  return (roll - neutralRoll + 540) % 360 - 180;
}

function moveDirection({ x, y }, map, profile, previous) {
  const horizontal = x > 0 ? map.right : map.left;
  const vertical = y > 0 ? map.down : map.up;
  const horizontalActive = Math.abs(x) >= (previous === horizontal ? profile.exit : profile.enter);
  const verticalActive = Math.abs(y) >= (previous === vertical ? profile.exit : profile.enter);
  if (horizontalActive && verticalActive && Math.abs(Math.abs(x) - Math.abs(y)) < 0.075) return 'diagonal';
  if (!horizontalActive) return verticalActive ? vertical : null;
  return verticalActive && Math.abs(y) > Math.abs(x) ? vertical : horizontal;
}

function displacement(hand, neutral) {
  return {
    // El video y el Canvas se muestran en espejo. El signo de x sigue esa vista.
    x: (neutral.x - hand.center.x) / neutral.palmLength,
    y: (hand.center.y - neutral.y) / neutral.palmLength,
  };
}

function steer(hand, neutral, profile, previous) {
  const move = moveDirection(displacement(hand, neutral), steering, profile, previous);
  if (move) return move;
  const roll = relativeRoll(hand.inclination.roll, neutral.roll);
  const tilt = roll > 0 ? steering.left : steering.right;
  const threshold = previous === tilt ? profile.tiltExit : profile.tiltEnter;
  return Math.abs(roll) >= threshold ? tilt : null;
}

function actuate(hand, neutral, profile, settings, previous) {
  if (hand.fist) return null;
  const pinchThreshold = previous === 'EXCAVAR' ? settings.pinchExitRatio : settings.pinchEnterRatio;
  if (hand.pinchRatio <= pinchThreshold) return 'EXCAVAR';
  if (hand.indexOnly) return 'DESCARGAR';
  return moveDirection(displacement(hand, neutral), mechanisms, profile, previous);
}

export function interpret(hands, {
  aspectRatio = 1, settings = gestureSettings, neutral = null, previous = null,
  active = null, mode = 'auto', profile = sensitivity[defaultSensitivity],
} = {}) {
  const measured = measureHands(hands, { aspectRatio, settings });
  const result = (kind, reason, gesture = null) => ({ kind, reason, gesture, hands: measured });

  if (measured.length && measured.every(({ geometry }) => geometry?.fist)) {
    return result('stop', measured.length === 1 ? 'Puño cerrado' : 'Ambos puños');
  }
  if (!measured.length || measured.some(({ geometry }) => !geometry)) {
    return result('lost', 'Muestra una mano a la cámara');
  }

  const tracked = controlHands(measured, settings, mode);
  if (!tracked) {
    const hint = mode === 'auto'
      ? 'Gira la palma hacia la cámara o elige una función para tu mano'
      : 'Muestra una sola mano para la función seleccionada';
    return result('ambiguous', hint);
  }
  if (tracked.left?.fist) return result('ambiguous', 'Mantén abierta la mano izquierda');

  if (!neutral) return result('calibration', 'Mano detectada. Colócala recta para calibrar');
  const usable = Object.entries(tracked).filter(([key]) => neutral[key]);
  if (!usable.length) return result('lost', 'Vuelve a mostrar la mano calibrada');
  if (active && mode === 'auto') {
    const activeSide = Object.values(steering).includes(active) ? 'left' : 'right';
    if (!tracked[activeSide]) return result('lost', 'Se perdió la mano que controlaba el movimiento');
  }

  const candidates = usable.map(([side, hand]) => {
    const drives = side === 'left' || (side === 'single' && mode === 'orugas');
    return drives
      ? steer(hand, neutral[side], profile, previous)
      : actuate(hand, neutral[side], profile, settings, previous);
  }).filter(Boolean);

  if (candidates.includes('diagonal')) return result('ambiguous', 'Desplaza la mano en una sola dirección');
  if (candidates.length > 1) return result('ambiguous', 'Mueve una sola mano');
  return candidates.length
    ? result('gesture', 'Gesto reconocido', candidates[0])
    : result('neutral', 'Postura neutra');
}
