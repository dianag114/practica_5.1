// Solo incorporamos adaptadores respaldados por contratos verificados.
export const remoteSettings = Object.freeze({
  rest: null,
  wss: null,
  restTimeoutMs: 5000,
  restMinWriteIntervalMs: 250,
  wsReconnectDelaysMs: Object.freeze([1000, 2000, 4000]),
});

export const handLandmarkerAssets = Object.freeze({
  targetFps: 24,
  // El bundle y ambos builds WASM provienen de @mediapipe/tasks-vision 0.10.21.
  bundleUrl: new URL('../vendor/mediapipe/vision_bundle.mjs', import.meta.url).href,
  wasmUrl: new URL('../vendor/mediapipe/wasm', import.meta.url).href,
  // Modelo oficial Hand Landmarker float16, revisión 1.
  modelUrl: new URL('../vendor/mediapipe/hand_landmarker.task', import.meta.url).href,
});

export const gestureSettings = Object.freeze({
  minPalmLength: 0.02,
  minHandednessScore: 0.65,
  extendedAngle: 155,
  flexedAngle: 135,
  extendedReach: 0.88,
  flexedReach: 0.83,
  tiltEnterDegrees: 22,
  tiltExitDegrees: 13,
  diagonalGapDegrees: 8,
  pinchEnterRatio: 0.25,
  pinchExitRatio: 0.35,
});

export const gestureTiming = Object.freeze({
  confirmMs: 250,
  lossMs: 200,
});
