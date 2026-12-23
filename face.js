/* 圆屏绘制：坐标按 240×240，与 1.28 寸屏一致。 */
const Face = (() => {
const ctx = document.getElementById("lcd").getContext("2d");
const MOODS = {
  calm: { w: 32, h: 44, top: 0, tilt: 0, bottom: 0, look: 0, blush: 0.25 },
  sleepy: { w: 34, h: 40, top: 0.58, tilt: 0, bottom: 0, look: 0, blush: 0.2 },
  grumpy: { w: 32, h: 42, top: 0.36, tilt: 0.13, bottom: 0, look: 9, blush: 0.5 },
  excited: { w: 38, h: 54, top: 0, tilt: 0, bottom: 0, look: 0, blush: 0.7 },
  dizzy: { w: 32, h: 34, top: 0.12, tilt: -0.25, bottom: 0.12, look: 0, blush: 0.1 },
  happy: { w: 38, h: 44, top: 0, tilt: 0, bottom: 0.55, look: 0, blush: 0.9 },
  asleep: { w: 36, h: 5, top: 0, tilt: 0, bottom: 0, look: 0, blush: 0.35 },
  soft: { w: 34, h: 40, top: 0.2, tilt: -0.12, bottom: 0.15, look: 0, blush: 0.6 }
};
let hopAt = -1, face = { ...MOODS.calm, y: 112, text: 0, dim: 0, mouth: 0, chew: 0, full: 0, sit: 0 }, shown = "", blinkAt = 2, dt = 0;

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.3 * (n >> 16) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255)) / 255;
}
function wrap(text, max) {
  const lines = [""];
  for (const token of text.match(/[\x21-\x7e]+|./g) || []) {
    const cur = lines[lines.length - 1];
    if (ctx.measureText(cur + token).width > max && !/^[，。！？：、]$/.test(token)) lines.push(token.trimStart());
    else lines[lines.length - 1] = cur + token;
  }
  return lines;
}
function eye(x, y, side, blink, ink, skin) {
  const h = Math.max(4, face.h * blink), w = face.w;
  ctx.fillStyle = ink;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) / 2.4); ctx.fill();
  ctx.fillStyle = skin;
  const lid = y - h / 2 + face.top * h, slope = face.tilt * w * side;
  if (face.top > 0.02 || Math.abs(face.tilt) > 0.02) {
    ctx.beginPath(); ctx.moveTo(x - w / 2 - 3, y - h / 2 - 4); ctx.lineTo(x + w / 2 + 3, y - h / 2 - 4);
    ctx.lineTo(x + w / 2 + 3, lid + slope); ctx.lineTo(x - w / 2 - 3, lid - slope); ctx.fill();
  }
  if (face.bottom > 0.02) {
    ctx.beginPath(); ctx.ellipse(x, y + h / 2 + 4, w * 0.62, face.bottom * h + 4, 0, 0, Math.PI * 2); ctx.fill();
  }
}
function draw(f, time, cfg, frameSec) {
  dt = frameSec;
  const target = MOODS[f.mood], hasText = !!f.text, hour = new Date(f.now).getHours();
  const sit = f.phase === "sit", quick = 1 - Math.exp(-dt * 9), slow = 1 - Math.exp(-dt * 1.5);
  const night = hour >= 19 || hour < 6, ease = 1 - Math.exp(-dt * (f.phase === "drive" ? 3 : sit && !hasText && !f.mouth && !f.chew ? 1.2 : 7));
  for (const k in target) face[k] += (target[k] - face[k]) * ease;
  face.y += ((hasText ? 76 : 112) - face.y) * ease;
  face.text += ((hasText ? 1 : 0) - face.text) * ease;
  face.dim += ((night ? 0.36 : sit ? 0.28 : f.phase === "drive" ? 0.15 : 0) - face.dim) * ease;
  face.mouth += ((f.mouth || 0) - face.mouth) * quick;
  face.chew += ((f.chew || 0) - face.chew) * quick;
  face.full += ((f.full || 0) - face.full) * quick;
  face.sit += ((sit ? 1 : 0) - face.sit) * slow;
  if (hasText) shown = f.text;

  const light = luminance(cfg.paint) > 0.45, ink = light ? "#22252b" : "#f4f3ef";
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = cfg.paint; ctx.fillRect(0, 0, 240, 240);

  if (time > blinkAt + 0.16) blinkAt = time + 3 + Math.random() * 4;
  const blink = time > blinkAt ? 0.1 : 1, breathe = Math.sin(time * 1.6) * 1.5 * (1 - face.sit) + Math.sin(time * 1.05) * 5 * face.sit;
  const since = time - hopAt, hop = since > 0 && since < 0.5 ? Math.abs(Math.sin(since * 4 * Math.PI)) * 7 * (1 - since * 2) : 0;
  const wobble = f.mood === "dizzy" ? Math.sin(time * 2.2) * 5 : 0;
  const x = 120 + face.look + wobble, y = face.y + breathe - hop;
  eye(x - 36, y + wobble / 2, 1, blink, ink, cfg.paint);
  eye(x + 36, y - wobble / 2, -1, blink, ink, cfg.paint);
  const munch = Math.sin(time * 11) * face.chew, bw = 22 + face.full * 16, bh = 9 + face.full * 13 + munch * 2;
  ctx.globalAlpha = Math.min(1, face.blush + face.full * 0.3) * 0.75; ctx.fillStyle = "#f08c7a";
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.roundRect(x + s * 66 - bw / 2, y + 26.5 - bh / 2, bw, bh, bh / 2); ctx.fill(); }
  const mouth = Math.min(1, Math.max(face.mouth, face.chew) * 3);
  if (mouth > 0.02) {
    ctx.globalAlpha = mouth; ctx.fillStyle = ink;
    ctx.beginPath(); ctx.ellipse(x + munch * 3, y + 44, 9 + face.mouth * 13, 2.5 + face.mouth * 20 + face.chew * (1.5 + munch), 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (face.text > 0.02) {
    ctx.globalAlpha = face.text; ctx.fillStyle = ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '600 19px "Microsoft YaHei","PingFang SC",sans-serif';
    const lines = wrap(shown, 172);
    lines.forEach((l, i) => ctx.fillText(l, 120, 158 + (i - (lines.length - 1) / 2) * 26));
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = `rgba(0,0,0,${face.dim})`; ctx.fillRect(0, 0, 240, 240);
}
return { draw, hop: time => { hopAt = time; } };
})();
