import { createApiClient } from './api-client.js';
import { createCamera } from './camera.js';
import { createCommandController } from './command-controller.js';
import { defaultSensitivity, gestureNames, gestureTiming, remoteSettings, sensitivity } from './config.js';
import { averageNeutral, calibrateNeutral, interpret, stableNeutral } from './gesture-engine.js';
import { createHandTracker } from './hand-tracker.js';
import { createSimulator } from './simulator.js';
import { createUI } from './ui.js';
import { createWsClient } from './ws-client.js';

const ui = createUI();
window.lucide?.createIcons({ attrs: { 'aria-hidden': 'true' } });
let session = null;
let neutral = null;
let mode = 'auto';
let watchdog = null;
let preparation = null;
const camera = createCamera(ui.video, ui.overlay, () => {
  failCamera('El dispositivo dejó de transmitir video.');
});
let profile = sensitivity[defaultSensitivity];
let commands = createCommandController({ confirmMs: profile.confirmMs });
const simulator = createSimulator(ui.simulatorCanvas);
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
    simulator.stop();
    if (preparation !== null) {
      ui.setCalibrationStatus(neutral ? 'Postura neutra calibrada' : 'Postura sin calibrar');
    }
    clearPreparation();
    clearInterval(watchdog);
    watchdog = null;
    showSimulation('STOP · ' + event.reason);
    ui.log('STOP · ' + event.reason);
  } else if (event.type === 'neutral') {
    showSimulation('Postura neutra confirmada.');
  } else {
    const name = gestureNames[event.gesture];
    showSimulation('Gesto confirmado · ' + name);
    ui.setGesture(name);
    simulator.run(event.gesture);
    ui.log('Simulación local · ' + name);
  }
}

function resetCameraView() {
  ui.setCameraState('closed');
  ui.setCalibrationActive(false);
  ui.setTrackingStatus('Detección inactiva');
  ui.setHands(null);
  ui.setCandidate(null);
  ui.setCameraError('');
  ui.setCalibrationStatus('Postura sin calibrar');
  showSimulation('Inicia la cámara y muestra una palma.');
}

function closeCamera(reason = 'Cámara cerrada') {
  const previousSession = session;
  session = null;
  neutral = null;
  clearPreparation();
  simulator.stop();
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
        const observation = interpret(hands, {
          aspectRatio, neutral, previous: commands.previous, active: commands.activeGesture, profile, mode,
        });
        if (preparation && observation.kind === 'stop') {
          ui.setCandidate({ kind: 'calibration', reason: 'Abre y endereza la palma para calibrar' });
        } else {
          ui.setCandidate(observation);
        }
        if (preparation) {
          updatePreparation(hands, observation, aspectRatio, time);
        } else {
          showTemporalEvent(commands.update(observation, time));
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
    showSimulation('Muestra una palma recta y pulsa Armar simulación.');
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

function clearPreparation() {
  if (preparation) clearTimeout(preparation.timeout);
  preparation = null;
}

function startPreparation(kind, armAfter = false) {
  const isCalibration = kind === 'calibrate';
  preparation = {
    kind,
    armAfter,
    since: null,
    samples: [],
    timeout: setTimeout(() => {
      preparation = null;
      if (isCalibration) ui.setCalibrationStatus(neutral ? 'Se conserva la calibración' : 'Postura sin calibrar');
      showSimulation('Centra una palma recta frente a la cámara y vuelve a intentarlo.');
    }, gestureTiming.preparationTimeoutMs),
  };
  showSimulation(isCalibration
    ? 'Mantén la palma abierta y recta para calibrar.'
    : 'Vuelve a poner recta la palma calibrada.');
}

function updatePreparation(hands, observation, aspectRatio, now) {
  const stage = preparation;
  if (stage.kind === 'calibrate') {
    const sample = calibrateNeutral(hands, { aspectRatio, mode });
    if (!sample || (stage.samples.length && !stableNeutral(stage.samples[0], sample))) {
      stage.since = null;
      stage.samples = [];
    }
    if (!sample) return;
    stage.since ??= now;
    stage.samples.push(sample);
    if (now - stage.since < gestureTiming.calibrationMs || stage.samples.length < 4) return;

    neutral = { ...neutral, ...averageNeutral(stage.samples) };
    clearPreparation();
    ui.setCalibrationStatus('Postura neutra calibrada');
    ui.log('Postura neutra calibrada.');
    if (stage.armAfter) startPreparation('arm');
    else showSimulation('Postura guardada. Pulsa Armar simulación.');
    return;
  }

  if (observation.kind !== 'neutral') {
    stage.since = null;
    if (observation.kind === 'lost' && mode === 'auto' &&
        calibrateNeutral(hands, { aspectRatio, mode })) {
      ui.setCalibrationStatus('Esperando postura estable…');
      startPreparation('calibrate', true);
    }
    return;
  }
  stage.since ??= now;
  if (now - stage.since < gestureTiming.neutralArmMs) return;
  clearPreparation();
  commands.arm(now);
  commands.update(observation, now);
  showSimulation('Armada. Mantén la palma recta un instante.');
  ui.log('Simulación local armada.');
  watchdog = setInterval(() => showTemporalEvent(commands.tick(performance.now())), 25);
}

ui.captureNeutralButton.addEventListener('click', () => {
  if (preparation || commands.armed || !session?.tracker) return;
  ui.setCalibrationStatus('Esperando postura estable…');
  startPreparation('calibrate');
});

ui.armButton.addEventListener('click', () => {
  if (commands.armed) {
    showTemporalEvent(commands.stop('Desarmada manualmente'));
    return;
  }
  if (preparation || !session?.tracker) return;
  if (neutral) {
    startPreparation('arm');
  } else {
    ui.setCalibrationStatus('Esperando postura estable…');
    startPreparation('calibrate', true);
  }
});

ui.controlModeSelect.addEventListener('change', () => {
  const next = ui.controlModeSelect.value;
  if (commands.armed || preparation) {
    showTemporalEvent(commands.stop('Función de la mano cambiada') ?? { type: 'stop', reason: 'Función de la mano cambiada' });
  }
  if (mode === 'auto' || next === 'auto') neutral = null;
  mode = next;
  ui.setCalibrationStatus(neutral ? 'Postura neutra calibrada' : 'Postura sin calibrar');
  showSimulation('Muestra una palma recta y pulsa Armar simulación.');
});

ui.sensitivitySelect.addEventListener('change', () => {
  const next = sensitivity[ui.sensitivitySelect.value];
  if (!next) return;
  if (commands.armed || preparation) {
    showTemporalEvent(commands.stop('Sensibilidad ajustada') ?? { type: 'stop', reason: 'Sensibilidad ajustada' });
  }
  profile = next;
  commands = createCommandController({ confirmMs: next.confirmMs });
  ui.setHoldTime(next.confirmMs);
});

ui.resetSimulatorButton.addEventListener('click', () => simulator.reset());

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
ui.setHoldTime(profile.confirmMs);
ui.lockSending();
ui.setApiConfigured(api.configured);
ui.log('Aplicación iniciada en modo local desarmado.');
