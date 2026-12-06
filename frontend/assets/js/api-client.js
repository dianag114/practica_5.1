import { remoteSettings } from './config.js';

const writeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class ApiError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function createApiClient({
  contract, timeoutMs, fetchRequest = globalThis.fetch, onActivity = () => {},
  minWriteIntervalMs = remoteSettings.restMinWriteIntervalMs, now = () => performance.now(),
}) {
  const { method, authenticate, encode, decode, responseType } = contract ?? {};
  const url = URL.canParse(contract?.url) ? new URL(contract.url) : null;
  const configured = url?.protocol === 'https:' && !url.username && !url.password && !url.hash &&
    writeMethods.has(method) && typeof authenticate === 'function' &&
    typeof encode === 'function' && typeof decode === 'function' &&
    ['json', 'empty'].includes(responseType) &&
    Number.isInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 0xffffffff &&
    Number.isInteger(minWriteIntervalMs) && minWriteIntervalMs > 0;
  let writing = false;
  let nextWriteAt = -Infinity;

  return {
    configured: Boolean(configured),

    async write(input) {
      if (!configured) throw new ApiError('configuration', 'El contrato de escritura HTTPS no está configurado.');
      if (writing || now() < nextWriteAt) {
        throw new ApiError('write-rate-limit', 'Escritura bloqueada por el límite de ráfagas.');
      }
      const auth = authenticate();
      if (!auth || typeof auth !== 'object') {
        throw new ApiError('authentication', 'La autenticación REST no está disponible.');
      }

      // El contrato confirmado determina el contenido de la solicitud y su autenticación.
      const encoded = encode(input);
      const headers = new Headers(encoded.headers);
      new Headers(auth.headers).forEach((value, key) => headers.set(key, value));
      const signal = AbortSignal.timeout(timeoutMs);
      let status = null;

      writing = true;
      nextWriteAt = now() + minWriteIntervalMs;
      try {
        onActivity({ type: 'request', method });
        const response = await fetchRequest(url.href, {
          method,
          headers,
          body: encoded.body,
          credentials: auth.credentials ?? 'omit',
          redirect: 'error',
          signal,
        });
        status = response.status;
        if (!response.ok) throw new ApiError('http', 'La API respondió con HTTP ' + status + '.', status);

        let body;
        if (responseType === 'json') {
          try {
            body = await response.json();
          } catch (error) {
            if (error instanceof SyntaxError) {
              throw new ApiError('invalid-json', 'La respuesta HTTP contiene JSON inválido.', status);
            }
            throw error;
          }
        }

        let data;
        try {
          data = decode(body, response);
        } catch {
          throw new ApiError('response-format', 'La respuesta HTTP no cumple el formato configurado.', status);
        }
        onActivity({ type: 'response', status });
        return { status, data };
      } catch (error) {
        let failure = error;
        if (signal.aborted) {
          failure = new ApiError('timeout', 'Se agotó el tiempo de espera de la API.', status);
        } else if (!(error instanceof ApiError)) {
          failure = new ApiError('network', 'No se pudo completar la solicitud HTTPS.', status);
        }
        onActivity({ type: 'error', code: failure.code, status });
        throw failure;
      } finally {
        writing = false;
      }
    },
  };
}
