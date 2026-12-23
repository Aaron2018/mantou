/* 不模仿人声，只用圆润的短音。chirp：[开始, 时长, 音高走向, 音量]；bell：[开始, 音高, 音量]。单位秒 / Hz。 */
const Voice = (() => {
  const STYLES = { chirp: "小动物", bell: "木琴" };
  const SOUNDS = {
    huh: { label: "嗯？", chirp: [[0, 0.09, [720, 780], 0.7], [0.12, 0.2, [800, 900, 1300], 1]],
      bell: [[0, 784, 0.7], [0.12, 1047, 1]] },
    hmph: { label: "哼", chirp: [[0, 0.07, [920, 860], 0.8], [0.1, 0.26, [900, 760, 500], 1]],
      bell: [[0, 659, 1], [0.1, 494, 0.9]] },
    yawn: { label: "哈欠", chirp: [[0, 0.85, [540, 880, 980, 820, 480], 0.8], [0.95, 0.1, [600, 700], 0.5]],
      bell: [[0, 784, 0.8], [0.2, 659, 0.7], [0.44, 587, 0.6], [0.74, 523, 0.5]] },
    happy: { label: "开心", chirp: [[0, 0.09, [780, 1020], 0.8], [0.13, 0.09, [960, 1260], 0.9], [0.26, 0.24, [1200, 1660, 1520], 1]],
      bell: [[0, 1047, 0.8], [0.1, 1319, 0.8], [0.2, 1568, 0.9], [0.3, 2093, 0.8]] },
    soft: { label: "轻声", chirp: [[0, 0.3, [620, 740, 680], 0.6], [0.36, 0.34, [620, 560, 500], 0.5]],
      bell: [[0, 659, 0.6], [0.28, 523, 0.5]] },
    relent: { label: "算了", chirp: [[0, 0.16, [740, 540], 0.8], [0.4, 0.09, [660, 720], 0.7], [0.52, 0.18, [760, 1060], 0.9]],
      bell: [[0, 587, 0.8], [0.38, 784, 0.8], [0.5, 880, 0.9]] },
    done: { label: "到了", chirp: [[0, 0.09, [1000, 920], 0.8], [0.14, 0.2, [760, 640, 680], 0.9]],
      bell: [[0, 784, 0.8], [0.13, 523, 0.9]] },
    gulp: { label: "咕咚", chirp: [[0, 0.13, [760, 430], 0.9], [0.17, 0.16, [420, 700, 620], 0.8]],
      bell: [[0, 659, 0.8], [0.14, 440, 0.9]] },
    burp: { label: "嗝", chirp: [[0, 0.2, [440, 600, 420], 1], [0.3, 0.1, [760, 940], 0.5]],
      bell: [[0, 440, 1], [0.24, 784, 0.5]] }
  };
  const TONE = { tsundere: { pitch: 1, vol: 1 }, gentle: { pitch: 1.122, vol: 0.8 }, quiet: { pitch: 0.794, vol: 0.65 } };

  function glide(points, pitch) {
    const n = 64, out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1) * (points.length - 1), k = Math.min(points.length - 2, Math.floor(x));
      const s = (1 - Math.cos((x - k) * Math.PI)) / 2;
      out[i] = (points[k] + (points[k + 1] - points[k]) * s) * pitch;
    }
    return out;
  }
  function tone(ac, out, t, end, level, attack, setFreq) {
    const osc = ac.createOscillator(), env = ac.createGain();
    setFreq(osc.frequency);
    env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(level, t + attack);
    env.connect(out); osc.connect(env); osc.start(t); osc.stop(end + 0.01);
    return env.gain;
  }
  function build(ac, out, when, name, persona, gain, style) {
    const { pitch, vol } = TONE[persona], master = ac.createGain();
    master.gain.value = 0.45 * vol * gain; master.connect(out);
    if (style === "bell") {
      for (const [at, f, v] of SOUNDS[name].bell) for (const [mul, level, len] of [[1, 1, 0.5], [4, 0.18, 0.09]]) {
        const t = when + at;
        tone(ac, master, t, t + len, v * level, 0.004, q => { q.value = f * pitch * mul; })
          .exponentialRampToValueAtTime(0.0005, t + len);
      }
    } else {
      for (const [at, d, points, v] of SOUNDS[name].chirp) for (const [mul, level] of [[1, 1], [2, 0.14], [3, 0.04]]) {
        const t = when + at, attack = Math.min(0.025, d / 4);
        const env = tone(ac, master, t, t + d, v * level, attack, q => q.setValueCurveAtTime(glide(points, pitch * mul), t, d));
        env.setValueAtTime(v * level, t + d * 0.45); env.linearRampToValueAtTime(0, t + d);
      }
    }
    return master;
  }
  return { SOUNDS, STYLES, build };
})();
