import { handLandmarkerAssets } from './config.js';

// El cargador WASM usa variables globales mientras crea el grafo.
let pendingInitialization = Promise.resolve();

async function initializeLandmarker(signal) {
  signal.throwIfAborted();
  const { FilesetResolver, HandLandmarker } = await import(handLandmarkerAssets.bundleUrl);
  signal.throwIfAborted();
  const files = await FilesetResolver.forVisionTasks(handLandmarkerAssets.wasmUrl);
  signal.throwIfAborted();

  const landmarker = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: handLandmarkerAssets.modelUrl, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: handLandmarkerAssets.minHandDetectionConfidence,
    minHandPresenceConfidence: handLandmarkerAssets.minHandPresenceConfidence,
    minTrackingConfidence: handLandmarkerAssets.minTrackingConfidence,
  });

  if (signal.aborted) {
    landmarker.close();
    signal.throwIfAborted();
  }

  return { landmarker, connections: HandLandmarker.HAND_CONNECTIONS };
}

export async function createHandTracker(video, { signal, onFrame, onError }) {
  const initialization = pendingInitialization.then(() => initializeLandmarker(signal));
  pendingInitialization = initialization.catch(() => {});
  const { landmarker, connections } = await initialization;

  let animationFrame = null;
  let videoFrame = null;
  let lastVideoTime = -1;
  let lastInferenceAt = -Infinity;
  const minimumInterval = 1000 / handLandmarkerAssets.targetFps;

  function scheduleFrame() {
    if (signal.aborted) return;
    if (typeof video.requestVideoFrameCallback === 'function') {
      videoFrame = video.requestVideoFrameCallback(() => {
        videoFrame = null;
        animationFrame = requestAnimationFrame(processFrame);
      });
    } else {
      animationFrame = requestAnimationFrame(processFrame);
    }
  }

  function processFrame() {
    animationFrame = null;
    if (signal.aborted) return;

    const time = performance.now();
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime !== lastVideoTime && time - lastInferenceAt >= minimumInterval) {
      lastVideoTime = video.currentTime;
      lastInferenceAt = time;
      try {
        // MediaPipe recibe los píxeles originales. El espejo de CSS es solo visual.
        const result = landmarker.detectForVideo(video, time);
        const hands = result.landmarks.map((landmarks, index) => {
          const label = result.handedness[index]?.[0];
          return { landmarks, side: label?.categoryName, sideScore: label?.score };
        });
        onFrame(hands, connections);
      } catch (error) {
        onError(error);
        return;
      }
    }

    scheduleFrame();
  }

  scheduleFrame();

  return {
    close() {
      if (videoFrame !== null) video.cancelVideoFrameCallback(videoFrame);
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
      landmarker.close();
    },
  };
}
