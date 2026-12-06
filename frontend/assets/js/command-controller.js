import { gestureTiming } from './config.js';

export function createCommandController({ confirmMs = gestureTiming.confirmMs, lossMs = gestureTiming.lossMs } = {}) {
  let armed = false;
  let stopped = false;
  let needsNeutral = true;
  let candidate = null;
  let candidateSince = null;
  let confirmed = null;
  let previous = null;
  let problemSince = null;
  let problemReason = null;
  let lastFrame = null;

  function stop(reason) {
    const wasStopped = stopped;
    armed = false;
    stopped = true;
    needsNeutral = true;
    candidate = null;
    confirmed = null;
    previous = null;
    problemSince = null;
    problemReason = null;
    lastFrame = null;
    return wasStopped ? null : { type: 'stop', reason };
  }

  function tick(now) {
    if (!armed) return null;
    if (problemSince !== null && now - problemSince >= lossMs) return stop(problemReason);
    if (lastFrame !== null && now - lastFrame >= lossMs) return stop('Sin fotogramas nuevos');
    return null;
  }

  return {
    get armed() { return armed; },
    get needsNeutral() { return armed && needsNeutral; },
    get previous() { return previous; },
    get activeGesture() { return confirmed === 'neutral' ? null : confirmed; },
    sendingEnabled: false,

    arm(now) {
      if (armed) return;
      armed = true;
      stopped = false;
      candidate = null;
      lastFrame = now;
    },

    stop,
    tick,

    update(observation, now) {
      if (observation.kind === 'stop') return stop(observation.reason);
      const expired = tick(now);
      if (expired || !armed) return expired;
      lastFrame = now;

      if (observation.kind === 'lost' || observation.kind === 'ambiguous') {
        candidate = null;
        previous = null;
        problemSince ??= now;
        problemReason = observation.reason;
        return null;
      }

      problemSince = null;
      problemReason = null;

      const neutral = observation.kind === 'neutral';
      const next = neutral ? 'neutral' : observation.gesture;
      previous = neutral ? null : next;
      if (needsNeutral && !neutral) {
        candidate = null;
        return null;
      }
      if (next !== candidate) {
        candidate = next;
        candidateSince = now;
      }
      if (now - candidateSince < confirmMs || confirmed === next) return null;
      confirmed = next;
      if (neutral) {
        needsNeutral = false;
        return { type: 'neutral' };
      }
      return { type: 'gesture', gesture: next };
    },
  };
}
