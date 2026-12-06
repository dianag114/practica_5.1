// Solo incorporamos adaptadores respaldados por contratos verificados.
export const remoteSettings = Object.freeze({
  rest: null,
  wss: null,
  restTimeoutMs: 5000,
  restMinWriteIntervalMs: 250,
  wsReconnectDelaysMs: Object.freeze([1000, 2000, 4000]),
});

export const handLandmarkerAssets = Object.freeze({
  targetFps: 30,
  minHandDetectionConfidence: 0.35,
  minHandPresenceConfidence: 0.36,
  minTrackingConfidence: 0.42,
  // El bundle y ambos builds WASM provienen de @mediapipe/tasks-vision 0.10.21.
  bundleUrl: new URL('../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href,
  wasmUrl: new URL('../vendor/mediapipe/wasm', import.meta.url).href,
  // Modelo oficial Hand Landmarker float16, revisión 1.
  modelUrl: new URL('../vendor/mediapipe/hand_landmarker.task', import.meta.url).href,
});

export const gestureSettings = Object.freeze({
  minPalmLength: 0.015,
  minHandednessScore: 0.45,
  extendedAngle: 148,
  flexedAngle: 138,
  extendedReach: 0.86,
  flexedReach: 0.83,
  indexVerticalRatio: 0.7,
  pinchIndexProjection: 0.05,
  pinchIndexReach: 0.55,
  pinchEnterRatio: 0.32,
  pinchExitRatio: 0.44,
});

export const sensitivity = Object.freeze({
  'muy-alta': Object.freeze({ tiltEnter: 13, tiltExit: 8, confirmMs: 120 }),
  alta: Object.freeze({ tiltEnter: 17, tiltExit: 11, confirmMs: 165 }),
  normal: Object.freeze({ tiltEnter: 22, tiltExit: 13, confirmMs: 250 }),
});
export const defaultSensitivity = 'muy-alta';

export const gestureNames = Object.freeze({
  ADELANTE: 'Avanzar',
  ATRÁS: 'Retroceder',
  ORUGAS_IZQUIERDA: 'Girar orugas a la izquierda',
  ORUGAS_DERECHA: 'Girar orugas a la derecha',
  TORRETA_IZQUIERDA: 'Girar torreta a la izquierda',
  TORRETA_DERECHA: 'Girar torreta a la derecha',
  EXCAVAR: 'Excavar con la pala',
  DESCARGAR: 'Descargar la pala',
});

export const gestureTiming = Object.freeze({
  confirmMs: sensitivity[defaultSensitivity].confirmMs,
  lossMs: 200,
  calibrationMs: 400,
  neutralArmMs: 230,
  preparationTimeoutMs: 10000,
});
