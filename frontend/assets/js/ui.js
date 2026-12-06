import { gestureNames } from './config.js';

export function createUI(root = document) {
  const get = (id) => root.getElementById(id);
  const log = get('console');
  get('clear-console').addEventListener('click', () => log.replaceChildren());
  const cameraStatus = get('camera-status');
  const trackingStatus = get('tracking-status');
  const cameraError = get('camera-error');
  const candidate = get('gesture-candidate');
  const handLabels = { Left: get('left-hand'), Right: get('right-hand') };
  const video = get('camera-video');
  const overlay = get('camera-overlay');
  const placeholder = get('camera-placeholder');
  const placeholderTitle = get('camera-placeholder-title');
  const placeholderHelp = get('camera-placeholder-help');
  const startButton = get('start-camera');
  const closeButton = get('close-camera');
  const calibrateButton = get('calibrate');
  const captureNeutralButton = get('capture-neutral');
  const armButton = get('arm-simulation');
  const sendingSwitch = get('enable-sending');
  const wsButton = get('connect-wss');
  const timeFormat = new Intl.DateTimeFormat('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  return {
    video,
    overlay,
    startButton,
    closeButton,
    calibrateButton,
    captureNeutralButton,
    armButton,
    wsButton,
    stopButton: get('stop'),
    sensitivitySelect: get('sensitivity'),
    controlModeSelect: get('control-mode'),
    simulatorCanvas: get('simulator-canvas'),
    resetSimulatorButton: get('reset-simulator'),

    setHoldTime(milliseconds) {
      get('hold-time').textContent = milliseconds + ' ms';
    },

    setCandidate(observation) {
      const message = observation?.gesture
        ? 'Detectado · ' + gestureNames[observation.gesture]
        : observation?.kind === 'stop' ? 'DETENER · ' + observation.reason : observation?.reason ?? 'La detección aparecerá aquí.';
      if (candidate.textContent !== message) candidate.textContent = message;
      const state = observation?.kind ?? 'inactive';
      if (candidate.dataset.state !== state) candidate.dataset.state = state;
    },

    setCameraState(state) {
      const active = state === 'active';
      const opening = state === 'opening';
      cameraStatus.textContent = active ? 'Cámara activa' : opening ? 'Abriendo cámara…' : 'Cámara cerrada';
      cameraStatus.className = active ? 'text-lime' : 'text-purple';
      video.hidden = !active;
      overlay.hidden = !active;
      placeholder.hidden = active;
      placeholderTitle.textContent = opening ? 'Abriendo cámara…' : 'La cámara está cerrada';
      placeholderHelp.textContent = opening
        ? 'Concede acceso si el navegador lo solicita.'
        : 'Inicia la cámara y muestra una palma.';
      startButton.disabled = active || opening;
      closeButton.disabled = !active && !opening;
      calibrateButton.disabled = !active;
    },

    setCalibrationActive(active) {
      calibrateButton.setAttribute('aria-pressed', String(active));
    },

    setTrackingStatus(message) {
      trackingStatus.textContent = message;
    },

    setCameraError(message) {
      cameraError.hidden = !message;
      cameraError.textContent = message;
    },

    setCalibrationStatus(message) {
      get('calibration-status').textContent = message;
    },

    setSimulation({ armed, ready }, message) {
      get('mode-status').textContent = armed ? 'Simulación local · Armada' : 'Simulación local · Desarmada';
      get('simulation-status').textContent = message;
      captureNeutralButton.disabled = !ready || armed;
      armButton.disabled = !ready;
      armButton.textContent = armed ? 'Desarmar simulación' : 'Armar simulación';
    },

    setHands(hands) {
      if (hands) {
        const count = hands.length;
        const message = 'Detección local activa · ' + (count === 1 ? '1 mano' : count + ' manos');
        if (trackingStatus.textContent !== message) trackingStatus.textContent = message;
      }
      for (const [side, label] of Object.entries(handLabels)) {
        const count = hands?.filter((hand) => hand.side === side).length ?? 0;
        let message = '—';
        if (hands) message = count ? '21 puntos' : 'Sin detectar';
        if (count > 1) message = count + ' detecciones';
        label.dataset.detected = String(count === 1);
        if (label.textContent !== message) label.textContent = message;
      }
    },

    lockSending() {
      sendingSwitch.checked = false;
      sendingSwitch.disabled = true;
    },

    setGesture(gesture) {
      get('local-gesture').textContent = gesture;
      get('rest-request').textContent = 'Simulación · ' + gesture;
    },

    setApiConfigured(configured) {
      get('api-status').textContent = configured ? 'Contrato HTTPS configurado' : 'Contrato HTTPS pendiente';
    },

    setApiActivity(activity) {
      const request = get('rest-request');
      const response = get('http-response');
      if (activity.type === 'request') {
        request.textContent = activity.method + ' · Solicitada';
        response.textContent = 'En espera';
        return;
      }
      if (activity.type === 'response') {
        response.textContent = 'HTTP ' + activity.status;
        return;
      }
      const detail = {
        timeout: 'Tiempo de espera agotado',
        network: 'Error de transporte HTTPS',
        'invalid-json': 'JSON inválido',
        'response-format': 'Formato no reconocido',
      }[activity.code];
      if (activity.status === null) {
        request.textContent = detail;
        response.textContent = 'Sin respuesta HTTP';
      } else {
        response.textContent = ['HTTP ' + activity.status, detail].filter(Boolean).join(' · ');
      }
    },

    setWsState(state) {
      const label = {
        unconfigured: 'Contrato WSS pendiente',
        disconnected: 'Desconectada',
        'authentication-required': 'Autenticación no disponible',
        connecting: 'Conectando',
        open: 'Transporte abierto',
        closing: 'Cerrando',
        error: 'Error de conexión',
        'connection-failed': 'No se pudo iniciar la conexión',
        reconnecting: 'Conexión interrumpida · Esperando reconexión',
        'reconnect-exhausted': 'Conexión interrumpida · Límite de reintentos alcanzado',
      }[state];
      get('ws-status').textContent = label;
      wsButton.disabled = ['unconfigured', 'closing', 'error'].includes(state);
      if (state === 'reconnecting') wsButton.textContent = 'Cancelar reconexión';
      else wsButton.textContent = ['open', 'connecting'].includes(state) ? 'Desconectar WSS' : 'Conectar WSS';
    },

    setWsEvent({ description, receivedAt }) {
      const time = timeFormat.format(receivedAt);
      get('ws-event').textContent = time + ' · ' + (description ?? 'Mensaje recibido con formato no reconocido');
    },

    log(message) {
      const now = new Date();
      const entry = root.createElement('p');
      const time = root.createElement('time');
      const description = root.createElement('span');
      time.dateTime = now.toISOString();
      time.textContent = timeFormat.format(now);
      description.textContent = '  ·  ' + message;
      entry.append(time, description);
      log.append(entry);
      if (log.childElementCount > 100) log.firstElementChild.remove();
      log.scrollTop = log.scrollHeight;
    },
  };
}
