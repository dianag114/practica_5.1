import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { remoteSettings } from '../frontend/assets/js/config.js';
import { createApiClient } from '../frontend/assets/js/api-client.js';
import { createWsClient } from '../frontend/assets/js/ws-client.js';

// Contratos ficticios exclusivos de las pruebas. Los transportes son dobles locales.
const restContract = {
  url: 'https://example.invalid/test',
  method: 'PATCH',
  authenticate: () => ({ credentials: 'same-origin' }),
  encode: (input) => ({ body: JSON.stringify(input) }),
  responseType: 'json',
  decode: (body) => body,
};

const wsContract = {
  url: 'wss://example.invalid/test',
  authenticate: () => ({}),
  describeEvent: (data) => {
    if (data === 'fuera-de-alcance') return null;
    if (data !== 'fixture') throw new Error('Formato inesperado');
    return 'Mensaje de prueba';
  },
};

test('REST bloquea la configuración vacía, HTTP, GET y la autenticación ausente', async () => {
  const fetchRequest = () => assert.fail('Se intentó enviar una solicitud');
  for (const [contract, code] of [
    [remoteSettings.rest, 'configuration'],
    [{ ...restContract, url: 'http://example.invalid/test' }, 'configuration'],
    [{ ...restContract, method: 'GET' }, 'configuration'],
    [{ ...restContract, authenticate: () => null }, 'authentication'],
  ]) {
    const client = createApiClient({ contract, fetchRequest, timeoutMs: 100 });
    await assert.rejects(client.write({}), { code });
  }
});

test('REST usa el método configurado y comunica la solicitud y respuesta por separado', async () => {
  const contract = { ...restContract };
  const events = [];
  const client = createApiClient({
    contract, timeoutMs: 100, onActivity: (event) => events.push(event),
    fetchRequest: async (url, options) => {
      assert.equal(url, restContract.url);
      assert.equal(options.method, 'PATCH');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'same-origin');
      assert.equal(options.body, JSON.stringify(['prueba']));
      assert.equal(events[0].type, 'request');
      return Response.json(['respuesta'], { status: 202 });
    },
  });
  contract.method = 'GET';
  assert.deepEqual(await client.write(['prueba']), { status: 202, data: ['respuesta'] });
  assert.deepEqual(events, [{ type: 'request', method: 'PATCH' }, { type: 'response', status: 202 }]);
});

test('REST distingue HTTP, JSON inválido, esquema inválido y transporte sin reintentar', async () => {
  for (const [code, status, fetchResponse, decode] of [
    ['http', 403, () => new Response('denegado', { status: 403 })],
    ['invalid-json', 200, () => new Response('no json')],
    ['response-format', 200, () => Response.json([]), () => { throw new Error('formato no válido'); }],
    ['network', null, () => { throw new TypeError('transporte no disponible'); }],
  ]) {
    let attempts = 0;
    const events = [];
    const client = createApiClient({
      contract: { ...restContract, decode: decode ?? restContract.decode },
      timeoutMs: 100, onActivity: (event) => events.push(event),
      fetchRequest: async () => { attempts++; return fetchResponse(); },
    });
    await assert.rejects(client.write({}), { code, status });
    assert.equal(attempts, 1);
    assert.deepEqual(events.at(-1), { type: 'error', code, status });
  }
});

test('REST aplica el tiempo de espera también al leer el cuerpo', async () => {
  let attempts = 0;
  const client = createApiClient({
    contract: restContract, timeoutMs: 15,
    fetchRequest: async (_url, { signal }) => {
      attempts++;
      return {
        status: 200, ok: true,
        json: () => new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      };
    },
  });
  await Promise.all([assert.rejects(client.write({}), { code: 'timeout', status: 200 }), setTimeout(25)]);
  assert.equal(attempts, 1);
});

test('REST permite cuerpo vacío cuando así lo define el contrato', async () => {
  const client = createApiClient({
    contract: { ...restContract, responseType: 'empty' }, timeoutMs: 100,
    fetchRequest: async () => new Response(null, { status: 204 }),
  });
  assert.deepEqual(await client.write({}), { status: 204, data: undefined });
});

test('REST bloquea escrituras concurrentes y ráfagas sin encolarlas', async () => {
  let time = 0;
  let attempts = 0;
  let finish;
  const client = createApiClient({
    contract: restContract, timeoutMs: 1000, minWriteIntervalMs: 250, now: () => time,
    fetchRequest: () => {
      attempts++;
      return new Promise((resolve) => { finish = resolve; });
    },
  });

  const first = client.write({});
  time = 100;
  await assert.rejects(client.write({}), { code: 'write-rate-limit' });
  finish(Response.json([]));
  await first;
  time = 249;
  await assert.rejects(client.write({}), { code: 'write-rate-limit' });
  assert.equal(attempts, 1);

  time = 250;
  const second = client.write({});
  time = 1000;
  await assert.rejects(client.write({}), { code: 'write-rate-limit' });
  finish(new Response(null, { status: 500 }));
  await assert.rejects(second, { code: 'http' });
  const third = client.write({});
  finish(Response.json([]));
  await third;
  assert.equal(attempts, 3);
});

class MockSocket extends EventTarget {
  readyState = 0;

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  close() {
    this.readyState = 2;
  }

  finish() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }

  message(data) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

test('WSS bloquea la configuración vacía, ws:// y la autenticación ausente', () => {
  const openSocket = () => assert.fail('Se intentó abrir un socket');
  for (const [contract, expected] of [
    [remoteSettings.wss, 'unconfigured'],
    [{ ...wsContract, url: 'ws://example.invalid/test' }, 'unconfigured'],
    [{ ...wsContract, authenticate: () => null }, 'authentication-required'],
    [{ ...wsContract, authenticate: () => ({ url: 'wss://other.invalid/test' }) }, 'connection-failed'],
  ]) {
    const states = [];
    const client = createWsClient({ contract, openSocket, onState: (state) => states.push(state) });
    assert.equal(client.connect(), false);
    assert.equal(states.at(-1), expected);
  }
});

test('WSS refleja solo los estados y mensajes recibidos del transporte', () => {
  const states = [];
  const events = [];
  const socket = new MockSocket();
  const client = createWsClient({
    contract: wsContract,
    openSocket: (url) => { assert.equal(url, wsContract.url); return socket; },
    onState: (state) => states.push(state),
    onEvent: (event) => events.push(event),
  });

  assert.equal(client.connect(), true);
  assert.equal(client.connect(), false);
  socket.message('fixture');
  assert.deepEqual(events, []);
  socket.open();
  socket.message('fixture');
  socket.message('fuera-de-alcance');
  socket.message('inesperado');
  assert.deepEqual(events.map(({ description }) => description), ['Mensaje de prueba', null]);
  assert.ok(events.every(({ receivedAt }) => receivedAt instanceof Date));
  client.disconnect();
  socket.message('fixture');
  socket.finish();
  assert.equal(events.length, 2);
  assert.deepEqual(states, ['disconnected', 'connecting', 'open', 'closing', 'disconnected']);
});

test('WSS aumenta la espera y agota el límite sin volver a armar ni enviar comandos', () => {
  const states = [];
  const sockets = [];
  const timers = [];
  let authentications = 0;
  const client = createWsClient({
    contract: { ...wsContract, authenticate() { authentications++; return {}; } },
    openSocket() {
      const socket = new MockSocket();
      sockets.push(socket);
      return socket;
    },
    onState: (state) => states.push(state),
    schedule: (run, delay) => { timers.push({ run, delay }); return timers.length; },
  });
  client.connect();
  sockets[0].open();
  sockets[0].dispatchEvent(new Event('error'));
  for (const [index, delay] of [1000, 2000, 4000].entries()) {
    sockets[index].finish();
    assert.equal(states.at(-1), 'reconnecting');
    assert.equal(client.connect(), false);
    assert.equal(timers[index].delay, delay);
    timers[index].run();
    sockets[index + 1].open();
  }
  sockets[3].finish();
  assert.equal(states.at(-1), 'reconnect-exhausted');
  assert.ok(states.includes('error'));
  assert.equal(timers.length, 3);
  assert.equal(sockets.length, 4);
  assert.equal(authentications, 4);
});

test('WSS cancela una reconexión pendiente con una desconexión manual', () => {
  const socket = new MockSocket();
  let pending;
  let cancelled;
  let attempts = 0;
  const client = createWsClient({
    contract: wsContract,
    openSocket: () => { attempts++; return socket; },
    schedule: (run) => { pending = run; return 5; },
    cancel: (timer) => { cancelled = timer; },
  });
  client.connect();
  socket.finish();
  client.disconnect();
  pending();
  assert.equal(attempts, 1);
  assert.equal(cancelled, 5);
});

test('WSS interrumpe la reconexión si no dispone de autenticación vigente', () => {
  const states = [];
  const socket = new MockSocket();
  let pending;
  let auth = {};
  const client = createWsClient({
    contract: { ...wsContract, authenticate: () => auth },
    openSocket: () => socket,
    onState: (state) => states.push(state),
    schedule: (run) => { pending = run; return 5; },
  });
  client.connect();
  socket.finish();
  auth = null;
  pending();
  assert.equal(states.at(-1), 'authentication-required');
});
