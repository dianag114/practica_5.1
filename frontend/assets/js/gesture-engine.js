import { gestureSettings } from './config.js';

const fingers = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};
const longFingers = ['index', 'middle', 'ring', 'pinky'];
const degrees = 180 / Math.PI;
const defaultNeutral = Object.freeze({ roll: 0, pitch: 0 });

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
  return {
    palmLength,
    inclination: {
      roll: Math.atan2(palm.x, -palm.y) * degrees,
      pitch: Math.atan2(palm.z, Math.hypot(palm.x, palm.y)) * degrees,
    },
    pinchRatio: length(vector(points[4], points[8])) / palmLength,
    fingers: digits,
    fist: states.every((state) => state === 'flexed'),
    open: states.every((state) => state === 'extended'),
    indexOnly: states[0] === 'extended' && states.slice(1).every((state) => state === 'flexed'),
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

export function calibrateNeutral(hands, { aspectRatio = 1, settings = gestureSettings } = {}) {
  if (hands.length !== 2) return null;
  const measured = measureHands(hands, { aspectRatio, settings });
  const left = bySide(measured, 'Left', settings);
  const right = bySide(measured, 'Right', settings);
  if (!left?.open || !right?.fist) return null;
  return { ...left.inclination };
}

function tiltDirection(inclination, neutral, settings, previous) {
  const roll = (inclination.roll - neutral.roll + 540) % 360 - 180;
  const pitch = inclination.pitch - neutral.pitch;
  const horizontal = roll > 0 ? 'IZQUIERDA' : 'DERECHA';
  const depth = pitch > 0 ? 'ATRÁS' : 'ADELANTE';
  const rollThreshold = previous === horizontal ? settings.tiltExitDegrees : settings.tiltEnterDegrees;
  const pitchThreshold = previous === depth ? settings.tiltExitDegrees : settings.tiltEnterDegrees;
  const horizontalActive = Math.abs(roll) >= rollThreshold;
  const depthActive = Math.abs(pitch) >= pitchThreshold;

  if (horizontalActive && depthActive) {
    if (Math.abs(Math.abs(roll) - Math.abs(pitch)) < settings.diagonalGapDegrees) return 'diagonal';
    return Math.abs(roll) > Math.abs(pitch) ? horizontal : depth;
  }
  if (horizontalActive) return horizontal;
  if (depthActive) return depth;
  return null;
}

export function interpret(hands, {
  aspectRatio = 1, settings = gestureSettings, neutral = defaultNeutral, previous = null,
} = {}) {
  const measured = measureHands(hands, { aspectRatio, settings });
  const result = (kind, reason, gesture = null) => ({ kind, reason, gesture, hands: measured });

  // La parada por dos puños no depende de los rótulos izquierda/derecha del modelo.
  if (measured.length === 2 && measured.every(({ geometry }) => geometry?.fist)) {
    return result('stop', 'Ambos puños');
  }
  if (measured.length < 2 || measured.some(({ geometry }) => !geometry)) {
    return result('lost', 'Faltan manos o landmarks válidos');
  }

  const left = bySide(measured, 'Left', settings);
  const right = bySide(measured, 'Right', settings);
  if (measured.length !== 2 || !left?.open || !right) {
    return result('ambiguous', 'Lateralidad o postura ambigua');
  }

  const direction = tiltDirection(left.inclination, neutral, settings, previous);
  if (direction === 'diagonal') return result('ambiguous', 'Inclinación diagonal');

  const pinchThreshold = previous === 'PINZA' ? settings.pinchExitRatio : settings.pinchEnterRatio;
  let gesture = null;
  if (!right.fist) {
    if (right.pinchRatio <= pinchThreshold) gesture = 'PINZA';
    else if (right.open) gesture = 'PALMA';
    else if (right.indexOnly) gesture = 'ÍNDICE';
    else return result('ambiguous', 'Postura de la mano derecha ambigua');
  }

  if (direction && gesture) return result('ambiguous', 'Inclinación y gesto simultáneos');
  if (direction || gesture) return result('gesture', 'Geometría local', direction ?? gesture);
  return result('neutral', 'Postura neutra');
}
