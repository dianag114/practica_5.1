const initialPose = Object.freeze({ x: 260, y: 121, heading: 0, turret: 0, reach: 0, bucket: 0 });
const step = 31;
const turn = Math.PI / 7;

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function movementTarget(pose, gesture) {
  const target = { ...pose, reach: 0, bucket: 0 };
  switch (gesture) {
    case 'ADELANTE':
    case 'ATRÁS': {
      const distance = gesture === 'ADELANTE' ? step : -step;
      target.x = clamp(pose.x + Math.sin(pose.heading) * distance, 58, 462);
      target.y = clamp(pose.y - Math.cos(pose.heading) * distance, 48, 178);
      break;
    }
    case 'ORUGAS_IZQUIERDA': target.heading -= turn; break;
    case 'ORUGAS_DERECHA': target.heading += turn; break;
    case 'TORRETA_IZQUIERDA': target.turret -= turn; break;
    case 'TORRETA_DERECHA': target.turret += turn; break;
    case 'EXCAVAR':
    case 'DESCARGAR': break;
    default: return null;
  }
  return target;
}

export function createSimulator(canvas) {
  const context = canvas.getContext('2d');
  let pose = { ...initialPose };
  let frame = null;

  function rectangle(x, y, width, height, radius, color) {
    context.fillStyle = color;
    context.beginPath();
    if (typeof context.roundRect === 'function') context.roundRect(x, y, width, height, radius);
    else context.rect(x, y, width, height);
    context.fill();
  }

  function line(x1, y1, x2, y2, color, width) {
    context.strokeStyle = color;
    context.lineWidth = width;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  }

  function draw() {
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.translate(pose.x, pose.y);
    context.rotate(pose.heading);

    rectangle(-28, -38, 56, 76, 10, '#0b0d1f');
    for (const side of [-1, 1]) {
      const x = side === -1 ? -28 : 14;
      rectangle(x, -37, 14, 74, 6, '#41345c');
      for (let y = -30; y <= 30; y += 9) line(x + 3, y, x + 11, y, '#ad8ddd', 2);
      rectangle(x + 5, -35, 4, 4, 2, '#49e7dc');
    }
    rectangle(-14, -25, 28, 50, 6, '#7460ab');

    context.rotate(pose.turret);
    rectangle(-17, -21, 34, 43, 7, '#ff9bd7');
    rectangle(-15, -19, 30, 37, 6, '#882fc7');
    rectangle(-13, -14, 12, 17, 4, '#49e7dc');
    rectangle(4, 8, 10, 9, 2, '#592285');

    const wrist = -61 - pose.reach;
    line(5, -9, 5, wrist, '#3c215b', 11);
    line(5, -13, 5, wrist, '#d699ff', 7);
    rectangle(1, -27, 8, 8, 4, '#c2fb70');
    context.translate(5, wrist);
    context.rotate(pose.bucket);
    rectangle(-11, -12, 22, 13, 4, '#ff74cb');
    for (const x of [-7, 0, 7]) line(x, -9, x, -15, '#ffc3e8', 2);
    context.restore();
  }

  function stop() {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  }

  draw();
  return {
    stop,

    reset() {
      stop();
      pose = { ...initialPose };
      draw();
    },

    run(gesture) {
      const target = movementTarget(pose, gesture);
      if (!target) return;
      stop();
      const start = { ...pose };
      const startTime = performance.now();
      const digging = gesture === 'EXCAVAR';
      const dumping = gesture === 'DESCARGAR';
      const duration = digging || dumping ? 560 : 330;

      function animate(time) {
        const progress = clamp((time - startTime) / duration, 0, 1);
        const eased = progress * (2 - progress);
        for (const key of Object.keys(target)) pose[key] = start[key] + (target[key] - start[key]) * eased;
        if (digging || dumping) {
          pose.reach += Math.sin(Math.PI * progress) * (digging ? 14 : 22);
          pose.bucket += Math.sin(Math.PI * progress) * (digging ? -0.95 : 1.15);
        }
        draw();
        frame = progress < 1 ? requestAnimationFrame(animate) : null;
      }

      frame = requestAnimationFrame(animate);
    },
  };
}
