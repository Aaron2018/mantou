/* 停车后坐一会儿：只记“放下了几件”，不知道内容。不依赖浏览器，时间单位毫秒。 */
const Sit = (() => {
  const RULES = { holdMs: 600, chewMs: 3200, relaxMs: 45000, sleepyMs: 100000, asleepMs: 240000, lineMs: 6000, digestMs: 2 * 3600000, fullAt: 3 };
  const LINES = {
    tsundere: {
      held: ["去吧。这个我看着。", "放我这儿，不收你停车费。", "行了，去吧。它跑不了。"],
      quiet: ["坐够了？去吧。", "什么都没说也行。去吧。"],
      back: ["嗝。上次那个，我消化了一半。", "不好吃。剩下一半你自己来。", "嗝。也没你想的那么大一个。"]
    },
    gentle: {
      held: ["去吧，这个先放我这儿。", "我帮你看着，你轻一点走。"],
      quiet: ["坐一会儿也很好。去吧。", "不急。准备好了再去。"],
      back: ["嗝。上次那个，我消化掉一点了。", "上次那个变小了一点，你看看？"]
    },
    quiet: { held: ["去吧。我看着。", "放这儿。"], quiet: ["嗯。去吧。", "去吧。"], back: ["嗝。小了点。", "嗝。还剩一半。"] }
  };
  const newSit = () => ({ count: 0, total: 0, held: 0, heldAt: 0 });
  const line = (persona, kind, n) => { const l = LINES[persona][kind]; return l[n % l.length]; };
  const digested = (s, now) => s.held > 0 && now - s.heldAt >= RULES.digestMs;
  const swallow = (s, now) => ({ ...s, total: s.total + 1, held: s.held + 1, heldAt: now });
  const release = s => ({ ...s, held: 0, heldAt: 0 });

  /* v：touchAt 最近一次互动，holdAt 按下时刻，ateAt 咽下时刻（没有则为 0），text / textAt 要说的话。 */
  function look(s, v, now) {
    const full = Math.min(1, s.held / RULES.fullAt), base = { phase: "sit", full, mouth: 0, chew: 0, text: "" };
    if (v.text && now - v.textAt < RULES.lineMs) return { ...base, mood: "soft", text: v.text };
    if (v.holdAt) return { ...base, mood: "calm", mouth: Math.min(1, (now - v.holdAt) / 1500) };
    if (v.ateAt && now - v.ateAt < RULES.chewMs) return { ...base, mood: "soft", chew: 1, full: Math.min(1, full + 0.35) };
    const idle = now - v.touchAt;
    return { ...base, mood: idle < RULES.relaxMs ? "calm" : idle < RULES.sleepyMs ? "soft" : idle < RULES.asleepMs ? "sleepy" : "asleep" };
  }
  return { RULES, LINES, newSit, line, digested, swallow, release, look };
})();
