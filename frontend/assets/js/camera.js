const handColors = { Left: '#ffa6db', Right: '#8dd9ff' };

function waitForMetadata(video, signal) {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const options = { once: true, signal: listeners.signal };

    signal.addEventListener('abort', () => {
      listeners.abort();
      reject(signal.reason);
    }, options);
    video.addEventListener('loadedmetadata', () => {
      listeners.abort();
      resolve();
    }, options);
    video.addEventListener('error', () => {
      listeners.abort();
      reject(new Error('No se pudieron leer los metadatos del video.'));
    }, options);
  });
}

export function createCamera(video, canvas, onEnded) {
  const context = canvas.getContext('2d');
  let stream = null;
  let guideVisible = false;
  let hands = [];
  let connections = [];

  function drawHands(width, height) {
    const scale = Math.max(2, Math.min(width, height) / 160);

    for (const { landmarks, side } of hands) {
      const color = handColors[side] ?? '#b1ff9f';
      context.strokeStyle = color;
      context.lineWidth = scale;
      context.lineCap = 'round';
      context.beginPath();

      for (const { start, end } of connections) {
        const from = landmarks[start];
        const to = landmarks[end];
        context.moveTo(from.x * width, from.y * height);
        context.lineTo(to.x * width, to.y * height);
      }
      context.stroke();

      context.fillStyle = color;
      for (const { x, y } of landmarks) {
        context.beginPath();
        context.arc(x * width, y * height, scale * 1.2, 0, Math.PI * 2);
        context.fill();
      }
    }
  }

  function drawGuide(width, height) {
    context.save();
    context.strokeStyle = '#b1ff9f';
    context.lineWidth = Math.max(2, width / 270);
    context.setLineDash([width / 70, width / 100]);
    context.strokeRect(width * 0.2, height * 0.18, width * 0.6, height * 0.64);
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(width * 0.47, height / 2);
    context.lineTo(width * 0.53, height / 2);
    context.moveTo(width / 2, height * 0.46);
    context.lineTo(width / 2, height * 0.54);
    context.stroke();
    context.restore();
  }

  function drawOverlay() {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!stream || !width || !height) return;

    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.clearRect(0, 0, width, height);
    if (guideVisible) drawGuide(width, height);
    drawHands(width, height);
  }

  video.addEventListener('resize', drawOverlay);

  return {
    async open(signal) {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('La captura requiere un navegador compatible y un origen seguro, como localhost.');
      }
      if (!context) throw new Error('El navegador no pudo inicializar el Canvas.');

      const newStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (signal.aborted) {
        newStream.getTracks().forEach((track) => track.stop());
        signal.throwIfAborted();
      }

      stream = newStream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', onEnded, { once: true, signal });
      }

      video.srcObject = stream;
      await waitForMetadata(video, signal);
      signal.throwIfAborted();
      await video.play();
      signal.throwIfAborted();
      drawOverlay();
    },

    close() {
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      video.pause();
      video.srcObject = null;
      guideVisible = false;
      hands = [];
      connections = [];
      canvas.width = 0;
      canvas.height = 0;
    },

    setHands(detectedHands, handConnections) {
      hands = detectedHands;
      connections = handConnections;
      drawOverlay();
    },

    toggleGuide() {
      guideVisible = !guideVisible;
      drawOverlay();
      return guideVisible;
    },
  };
}
