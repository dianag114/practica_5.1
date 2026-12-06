import { remoteSettings } from './config.js';

function secureSocketUrl(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === 'wss:' && !url.username && !url.password && !url.hash ? url : null;
}

export function createWsClient({
  contract, openSocket = (url, protocols) => new WebSocket(url, protocols),
  onState = () => {}, onEvent = () => {},
  reconnectDelaysMs = remoteSettings.wsReconnectDelaysMs,
  schedule = setTimeout, cancel = clearTimeout,
}) {
  const url = secureSocketUrl(contract?.url);
  const configured = Boolean(url && typeof contract.authenticate === 'function' &&
    typeof contract.describeEvent === 'function');
  let socket = null;
  let reconnectTimer = null;
  let reconnectIndex = 0;
  let connectionRequested = false;

  onState(configured ? 'disconnected' : 'unconfigured');

  function stopAttempt(state) {
    connectionRequested = false;
    onState(state);
    return false;
  }

  function retryAfterClose() {
    if (reconnectIndex >= reconnectDelaysMs.length) return stopAttempt('reconnect-exhausted');
    const delay = reconnectDelaysMs[reconnectIndex++];
    reconnectTimer = schedule(() => {
      reconnectTimer = null;
      if (connectionRequested) openConnection();
    }, delay);
    onState('reconnecting');
  }

  function openConnection() {
    let connection;
    try {
      const auth = contract.authenticate(url.href);
      if (!auth || typeof auth !== 'object') return stopAttempt('authentication-required');

      const authenticatedUrl = secureSocketUrl(auth.url ?? url.href);
      if (!authenticatedUrl || authenticatedUrl.origin !== url.origin || authenticatedUrl.pathname !== url.pathname) {
        return stopAttempt('connection-failed');
      }
      connection = openSocket(authenticatedUrl.href, auth.protocols);
    } catch {
      return stopAttempt('connection-failed');
    }
    socket = connection;

    connection.addEventListener('open', () => {
      if (socket === connection && connectionRequested && connection.readyState === 1) onState('open');
    });
    connection.addEventListener('error', () => {
      if (socket === connection && connectionRequested) onState('error');
    });
    connection.addEventListener('close', () => {
      if (socket !== connection) return;
      socket = null;
      if (connectionRequested) retryAfterClose();
      else onState('disconnected');
    });
    connection.addEventListener('message', (message) => {
      if (socket !== connection || !connectionRequested || connection.readyState !== 1) return;
      let description;
      try {
        description = contract.describeEvent(message.data);
        // El adaptador de contrato devuelve null para eventos válidos fuera de alcance.
        if (description === null) return;
      } catch {
        // El transporte sí recibió un mensaje, aunque el contrato no lo reconozca.
      }
      onEvent({
        description: typeof description === 'string' && description.trim() ? description : null,
        receivedAt: new Date(),
      });
    });

    onState('connecting');
    return true;
  }

  return {
    configured,

    connect() {
      if (!configured || socket || connectionRequested) return false;
      connectionRequested = true;
      reconnectIndex = 0;
      return openConnection();
    },

    disconnect() {
      if (!connectionRequested) return;
      connectionRequested = false;
      if (reconnectTimer !== null) {
        cancel(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket) {
        if (socket.readyState < 2) socket.close();
        onState('closing');
      } else {
        onState('disconnected');
      }
    },
  };
}
