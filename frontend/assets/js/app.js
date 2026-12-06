import { createApiClient } from './api-client.js';
import { createCamera } from './camera.js';
import { createCommandController } from './command-controller.js';
import { gestureTiming, remoteSettings } from './config.js';
import { calibrateNeutral, interpret } from './gesture-engine.js';
import { createHandTracker } from './hand-tracker.js';
import { createUI } from './ui.js';
import { createWsClient } from './ws-client.js';

const ui = createUI();
window.lucide?.createIcons({ attrs: { 'aria-hidden': 'true' } });
let session = null;
let neutral = null;
let latestFrame = null;
let watchdog = null;
let preparation = null;
const camera = createCamera(ui.video, ui.overlay, () => {
  failCamera('El dispositivo dejó de transmitir video.');
});
const commands = createCommandController();
const api = createApiClient({
  contract: remoteSettings.rest,
  timeoutMs: remoteSettings.restTimeoutMs,
  onActivity(event) {
    ui.setApiActivity(event);
    if (event.type === 'error') stopForRemoteFailure('Error REST');
  },
});
let wsState;
const ws = createWsClient({
  contract: remoteSettings.wss,
  onState(state) {
    wsState = state;
    ui.setWsState(state);
    if (['error', 'reconnecting', 'reconnect-exhausted', 'connection-failed',
      'authentication-required', 'disconnected'].includes(state)) {
      stopForRemoteFailure('Sesión WSS no disponible');
    }
  },
  onEvent: ui.setWsEvent,
});

function showSimulation(message) {
  ui.setSimulation({
    armed: commands.armed,
    ready: Boolean(session?.tracker) && preparation === null,
    calibrated: neutral !== null,
  }, message);
}

function stopForRemoteFailure(reason) {
  if (!commands.armed && preparation === null) return;
  const event = commands.stop(reason);
  showTemporalEvent(event ?? { type: 'stop', reason });
}

function showTemporalEvent(event) {
  if (!event) return;
  if (event.type === 'stop') {
    if (preparation !== null) {
      ui.setCalibrationStatus(neutral ? 'Postura neutra calibrada' : 'Postura sin calibrar');
    }
    clearTimeout(preparation);
    preparation = null;
    clearInterval(watchdog);
    watchdog = null;
    showSimulation('STOP · ' + event.reason);
    ui.log('STOP · ' + event.reason);
  } else if (event.type === 'neutral') {
    showSimulation('Postura neutra confirmada.');
  } else {
    showSimulation('Gesto confirmado · ' + event.gesture);
    ui.setGesture(event.gesture);
    ui.log('Simulación local · ' + event.gesture);
  }
}

function resetCameraView() {
  ui.setCameraState('closed');
  ui.setCalibrationActive(false);
  ui.setTrackingStatus('Detección inactiva');
  ui.setHands(null);
  ui.setCameraError('');
  ui.setCalibrationStatus('Postura sin calibrar');
  showSimulation('Inicia la cámara y calibra la postura.');
}

function closeCamera(reason = 'Cámara cerrada') {
  const previousSession = session;
  session = null;
  neutral = null;
  latestFrame = null;
  clearTimeout(preparation);
  preparation = null;
  const event = commands.armed ? commands.stop(reason) : null;
  previousSession?.abortController.abort();
  camera.close();
  resetCameraView();
  previousSession?.tracker?.close();
  showTemporalEvent(event);
}

function failCamera(message, error) {
  closeCamera(message);
  ui.setCameraError(message);
  ui.log(error?.message ? message + ' ' + error.message : message);
}

function describeCameraError(error) {
  switch (error.name) {
    case 'NotAllowedError': return 'Permiso de cámara denegado. Revisa los permisos de este sitio.';
    case 'NotFoundError': return 'No se encontró una cámara disponible.';
    case 'NotReadableError': return 'No se pudo leer la cámara. Comprueba si otra aplicación la está usando.';
    default: return 'No se pudo iniciar la cámara. ' + error.message;
  }
}

ui.startButton.addEventListener('click', async () => {
  if (session) return;
  const currentSession = { abortController: new AbortController(), tracker: null };
  session = currentSession;
  const { signal } = currentSession.abortController;
  ui.setCameraError('');
  ui.setCameraState('opening');
  ui.log('Solicitando acceso a la cámara.');

  try {
    await camera.open(signal);
  } catch (error) {
    if (!signal.aborted) failCamera(describeCameraError(error));
    return;
  }

  if (signal.aborted) return;
  ui.setCameraState('active');
  ui.setTrackingStatus('Cargando detector de manos…');
  ui.log('Cámara local activa. Cargando modelo y WASM.');

  try {
    const tracker = await createHandTracker(ui.video, {
      signal,
      onFrame(hands, connections) {
        camera.setHands(hands, connections);
        ui.setHands(hands);
        const time = performance.now();
        const aspectRatio = ui.video.videoWidth / ui.video.videoHeight;
        latestFrame = { hands, time, aspectRatio };
        const observation = interpret(hands, { aspectRatio, neutral: neutral ?? undefined, previous: commands.previous });
        const event = commands.update(observation, time);
        if (observation.kind === 'stop' && preparation !== null && !event) {
          showTemporalEvent({ type: 'stop', reason: observation.reason });
        } else {
          showTemporalEvent(event);
        }
      },
      onError(error) {
        failCamera('Se interrumpió la detección de manos. Vuelve a iniciar la cámara.', error);
      },
    });
    if (signal.aborted) {
      tracker.close();
      return;
    }
    currentSession.tracker = tracker;
    ui.setTrackingStatus('Detección local activa');
    ui.setHands([]);
    showSimulation('Calibra la postura neutra.');
    ui.log('Detector de manos listo.');
  } catch (error) {
    if (!signal.aborted) {
      failCamera('No se pudo cargar el detector de manos. Comprueba los recursos locales de MediaPipe.', error);
    }
  }
});

ui.closeButton.addEventListener('click', () => {
  closeCamera();
  ui.log('Cámara cerrada.');
  ui.startButton.focus();
});

ui.calibrateButton.addEventListener('click', () => {
  const active = camera.toggleGuide();
  ui.setCalibrationActive(active);
  ui.log(active ? 'Guía de encuadre activada.' : 'Guía de encuadre oculta.');
});

function recentFrame(now) {
  return latestFrame && now - latestFrame.time < gestureTiming.lossMs ? latestFrame : null;
}

function prepare(message, finish) {
  preparation = setTimeout(() => {
    preparation = null;
    const now = performance.now();
    finish(recentFrame(now), now);
  }, 3000);
  showSimulation(message);
}

ui.captureNeutralButton.addEventListener('click', () => {
  if (preparation !== null || commands.armed || !session?.tracker) return;
  // Da tiempo para colocar ambas manos después de pulsar el botón.
  ui.setCalibrationStatus('Captura en 3 segundos…');
  prepare('Mantén la postura neutra para calibrar.', (frame) => {
    const calibration = frame && calibrateNeutral(frame.hands, { aspectRatio: frame.aspectRatio });
    if (!calibration) {
      ui.setCalibrationStatus('No se pudo calibrar. Muestra la palma izquierda y el puño derecho y vuelve a intentarlo.');
      showSimulation(neutral ? 'Se conserva la calibración anterior.' : 'Calibra la postura neutra.');
      return;
    }
    neutral = calibration;
    ui.setCalibrationStatus('Postura neutra calibrada');
    showSimulation('Simulación desarmada. Puedes calibrar de nuevo o armarla.');
    ui.log('Postura neutra calibrada.');
  });
});

ui.armButton.addEventListener('click', () => {
  if (commands.armed) {
    showTemporalEvent(commands.stop('Desarmada manualmente'));
    return;
  }
  if (preparation !== null || !neutral || !session?.tracker) return;
  prepare('Mantén la postura neutra. La simulación se armará en 3 segundos.', (frame, now) => {
    if (!frame || interpret(frame.hands, { aspectRatio: frame.aspectRatio, neutral }).kind !== 'neutral') {
      showSimulation('La simulación sigue desarmada. Adopta la postura neutra e inténtalo de nuevo.');
      return;
    }
    commands.arm(now);
    showSimulation('Armada. Mantén la postura neutra para confirmarla.');
    ui.log('Simulación local armada.');
    watchdog = setInterval(() => showTemporalEvent(commands.tick(performance.now())), 25);
  });
});

function stopManually() {
  commands.stop('DETENER manual');
  closeCamera();
  showTemporalEvent({ type: 'stop', reason: 'DETENER manual' });
}

ui.stopButton.addEventListener('click', stopManually);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return;
  stopManually();
  ui.stopButton.focus();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && (commands.armed || preparation !== null)) {
    const reason = 'La página dejó de estar visible';
    commands.stop(reason);
    showTemporalEvent({ type: 'stop', reason });
  }
});
ui.wsButton.addEventListener('click', () => {
  if (['connecting', 'open', 'reconnecting'].includes(wsState)) ws.disconnect();
  else ws.connect();
});
window.addEventListener('pagehide', () => {
  closeCamera();
  ws.disconnect();
});
resetCameraView();
ui.lockSending();
ui.setApiConfigured(api.configured);
ui.log('Aplicación iniciada en modo local desarmado.');
