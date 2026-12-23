/* 把 GPS 和运动传感器整理成 Core 需要的输入。不碰浏览器接口，时间由外部传入（毫秒），便于测试。 */
const Sensors = (() => {
  const STALE = 4000, MOVING = 2, QUIET = 0.2, HINT = 1.8, TAU = 0.4;

  function metres(a, b) {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 12742000 * Math.asin(Math.sqrt(h));
  }

  function create() {
    let fix = null, dv = 0, turn = 0;
    let motionAt = 0, hx = 0, hy = 0, hz = 0, shake = 0, peaks = [];

    /* 返回这次定位新增的米数。 */
    function onFix(p, now) {
      if (!(p.accuracy <= 100)) return 0;
      const prev = fix, dt = prev ? (now - prev.t) / 1000 : 0;
      if (prev && dt < 0.7) return 0;
      let v = p.speed >= 0 && p.speed !== null ? p.speed : prev && dt < 10 ? metres(prev, p) / dt : 0;
      if (v < 0.5) v = 0;
      fix = { lat: p.lat, lon: p.lon, accuracy: p.accuracy, heading: p.heading, v, t: now };
      dv = turn = 0;
      if (!prev) return 0;
      if (dt <= 3) {
        dv = (v - prev.v) / dt;
        if (v > 3 && prev.v > 3 && Number.isFinite(p.heading) && Number.isFinite(prev.heading)) {
          const deg = ((p.heading - prev.heading + 540) % 360) - 180;
          turn = v * deg * Math.PI / 180 / dt;
        }
      }
      if (dt <= 10) return (v + prev.v) / 2 * dt;
      /* 隧道或切到后台后：用直线距离补，偏短但不会凭空多算。 */
      const d = metres(prev, p);
      return d < Math.max(50, p.accuracy + prev.accuracy) || d / dt > 70 ? 0 : d;
    }

    /* a：不含重力的加速度，g：含重力。手机怎么摆都行，只取水平分量。 */
    function onMotion(a, g, now) {
      if (!a || !g || a.x === null || g.x === null) return;
      const ux = g.x - a.x, uy = g.y - a.y, uz = g.z - a.z, n = ux * ux + uy * uy + uz * uz;
      if (n < 1) return;
      const dt = Math.min(0.2, Math.max(0.001, (now - motionAt) / 1000)), k = 1 - Math.exp(-dt / TAU);
      const dot = (a.x * ux + a.y * uy + a.z * uz) / n;
      hx += (a.x - ux * dot - hx) * k; hy += (a.y - uy * dot - hy) * k; hz += (a.z - uz * dot - hz) * k;
      shake += (Math.hypot(a.x, a.y, a.z) - shake) * (1 - Math.exp(-dt / 2));
      motionAt = now;
      peaks.push([now, Math.hypot(hx, hy, hz)]);
      while (peaks[0][0] < now - 2000) peaks.shift();
    }

    function read(now) {
      const gps = !!fix && now - fix.t < STALE, motion = motionAt > 0 && now - motionAt < 2000;
      let along = gps ? dv : 0, lateral = gps ? turn : 0;
      /* GPS 判断方向，运动传感器判断力度：颠簸或拿起手机不会被当成急刹。 */
      if (gps && motion && Math.max(Math.abs(dv), Math.abs(turn)) >= HINT) {
        const h = Math.max(...peaks.map(p => p[1]));
        if (Math.abs(dv) >= Math.abs(turn)) { along = Math.sign(dv) * h; lateral = 0; }
        else { lateral = Math.sign(turn) * h; along = 0; }
      }
      const out = { along, lateral, moving: gps ? fix.v > MOVING : motion && shake > QUIET * 2 };
      if (gps) out.speed = fix.v;
      return { out, gps, motion, accuracy: fix ? fix.accuracy : null, stopped: gps ? fix.v <= MOVING : motion && shake < QUIET };
    }
    return { onFix, onMotion, read };
  }
  return { create };
})();
