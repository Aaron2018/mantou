/* 角色核心：不依赖浏览器，移植到 ESP32 时只需改写这一段。时间单位毫秒，速度 m/s，加速度 m/s²。 */
const Core = (() => {
  const DAY = 86400000;
  const RULES = {
    absenceDays: 3, harshAccel: 3.5, harshEvents: 3, dizzyLateral: 3.5,
    coldCoolant: 50, recordKm: 50, recordMin: 60, minTripSec: 120, moodDwellSec: 45
  };

  const LINES = {
    tsundere: {
      anniversary: ["{years} 年了。别误会，我只是数得清。"],
      milestone: ["第 {trips} 次出发。我可没有特意数。"],
      grudge: ["上次那几脚，我还记着呢。"],
      absence: ["哦，你还记得有辆车。", "{days} 天。我没在等，真的。"],
      cold: ["冷。先别跟我说话。", "等会儿，我还没醒透。"],
      wake: ["来了？走吧。", "又是你。行吧。"],
      milestoneEnd: ["第 {trips} 次，平安到了。勉强夸你一句。"],
      record: ["{trip}，最远的一次。下次还带我。"],
      lateEnd: ["到了。今天辛苦的是我，你也还行。"],
      harshEnd: ["刚才那几脚，我记下了。"],
      forgiven: ["今天开得不错。上次的事，算了。"],
      end: ["到了。不用谢。", "{trip}，也就那样吧。"]
    },
    gentle: {
      anniversary: ["我们在一起 {years} 年啦，谢谢你。"],
      milestone: ["第 {trips} 次一起出发，真好。"],
      grudge: ["今天我们慢一点，好不好？"],
      absence: ["{days} 天没见，有点想你。"],
      cold: ["有点冷，等我暖一暖。", "不急，我们慢慢来。"],
      wake: ["你来啦，今天也一起走。", "早就准备好了，出发吧。"],
      milestoneEnd: ["第 {trips} 次，也平安到了。"],
      record: ["{trip}，我们走得最远的一次。"],
      lateEnd: ["到了。这么晚，早点休息。"],
      harshEnd: ["到了就好，先缓一缓。"],
      forgiven: ["今天好稳，坐着很安心。"],
      end: ["到啦，今天也辛苦了。", "{trip}，和你一起就不远。"]
    },
    quiet: {
      anniversary: ["{years} 年。"], milestone: ["第 {trips} 次。"], grudge: ["慢点。"],
      absence: ["{days} 天。"], cold: ["冷。", "还没醒。"], wake: ["走。", "嗯。"],
      milestoneEnd: ["{trips} 次，都到了。"], record: ["{trip}。最远。"],
      lateEnd: ["到了。睡吧。"], harshEnd: ["……"], forgiven: ["稳。"], end: ["到了。", "嗯，到了。"]
    }
  };
  const PACKS = {
    q3: {
      tsundere: {
        anniversary: ["又一年了。你没换车，算你有眼光。"],
        cold: ["别催，小排量也需要起床时间。", "个头小，散热快，懂？"],
        wake: ["个头不大，脾气不小。走。", "上来吧，后排你又不坐。"],
        harshEnd: ["小排量也有脾气。那几脚，我记下了。"],
        record: ["{trip}。谁说小车跑不远？"],
        end: ["车位再小，我也停得进。", "到了。个头小，办事牢。"]
      },
      gentle: {
        cold: ["小小的发动机，也要慢慢暖。", "个子小，也怕冷呀。"],
        record: ["{trip}，小个子也能陪你走很远。"],
        end: ["小小的我，刚好装下你的一天。", "到啦，小个子也很可靠吧。"]
      },
      quiet: { cold: ["小排量。等等。", "小车。怕冷。"], record: ["{trip}。不小。"] }
    }
  };

  const newMemory = () => ({
    trips: 0, totalKm: 0, longestKm: 0, longestMin: 0, lateNights: 0,
    lastParkedAt: null, grudge: false, anniversaryYear: 0, lastLine: ""
  });

  const parseDate = s => { const [y, m, d] = (s || "").split("-").map(Number); return y ? { y, m, d } : null; };
  function anniversary(delivery, now) {
    const a = parseDate(delivery), b = new Date(now);
    if (!a || a.m !== b.getMonth() + 1 || a.d !== b.getDate()) return 0;
    return Math.max(0, b.getFullYear() - a.y);
  }
  const isMilestone = n => [100, 200].includes(n) || (n > 0 && n % 500 === 0);
  const isLate = now => { const h = new Date(now).getHours(); return h >= 22 || h < 5; };

  /* 只用拟声，不念台词；深夜音量减半。 */
  const SOUND_OF = {
    anniversary: "happy", milestone: "happy", grudge: "hmph", absence: "hmph", cold: "yawn", wake: "huh",
    milestoneEnd: "happy", record: "happy", lateEnd: "soft", harshEnd: "hmph", forgiven: "relent", end: "done"
  };
  const GENTLE_SOUND = { grudge: "soft", absence: "soft", harshEnd: "soft" };
  const pickSound = (cfg, event, now) => ({
    name: (cfg.persona === "gentle" && GENTLE_SOUND[event]) || SOUND_OF[event], gain: isLate(now) ? 0.5 : 1
  });

  function pickLine(cfg, event, vars, memory) {
    const extra = cfg.pack && PACKS[cfg.pack] && PACKS[cfg.pack][cfg.persona];
    const common = LINES[cfg.persona][event], special = (extra && extra[event]) || [];
    /* 每天都会遇到的事件混用两套台词，避免重复；少见事件优先用车型台词。 */
    const pool = ["wake", "cold", "end"].includes(event) ? [...common, ...special] : special.length ? special : common;
    const start = vars.trips % pool.length;
    const ordered = [...pool.slice(start), ...pool.slice(0, start)];
    const filled = ordered.map(l => l.replace(/\{(\w+)\}/g, (_, k) => vars[k]));
    return filled.find(l => l !== memory.lastLine) || filled[0];
  }

  /* first: 点火瞬间的传感器读数，没有 OBD 时不含 coolant / speed。 */
  function startTrip(memory, cfg, now, first) {
    const m = { ...memory }, trips = m.trips + 1;
    const days = m.lastParkedAt === null ? 0 : Math.floor((now - m.lastParkedAt) / DAY);
    const years = anniversary(cfg.delivery, now);
    const why = [];
    let event = "wake", mood = "calm";
    if (years && m.anniversaryYear !== years) {
      event = "anniversary"; mood = "happy"; m.anniversaryYear = years; why.push(`今天是提车 ${years} 周年`);
    } else if (isMilestone(trips)) {
      event = "milestone"; mood = "happy"; why.push(`这是第 ${trips} 次出发`);
    } else if (m.grudge) {
      event = "grudge"; mood = "grumpy"; why.push("上一趟开得很激烈，它还记着");
    } else if (days >= RULES.absenceDays) {
      event = "absence"; mood = cfg.persona === "gentle" ? "soft" : "grumpy"; why.push(`已经停放 ${days} 天`);
    } else if (first.coolant !== undefined && first.coolant < RULES.coldCoolant) {
      event = "cold"; mood = "sleepy"; why.push(`冷启动，水温只有 ${Math.round(first.coolant)}℃`);
    } else if (first.likelyCold) {
      event = "cold"; mood = "sleepy"; why.push("天冷又停了很久，估计还没热起来");
    } else why.push("普通的一次出发");
    const line = pickLine(cfg, event, { trips, days, years }, m);
    m.lastLine = line;
    return {
      m, cfg, trips, why, line, sound: pickSound(cfg, event, now), mood, wakeMood: mood, sec: 0, km: 0, hasKm: false, harsh: 0,
      wasHarsh: false, moodAt: -Infinity, started: false, hadGrudge: memory.grudge
    };
  }

  /* 每秒调用一次。行驶中永远不返回文字。 */
  function step(t, now, s) {
    t.sec++;
    if (s.speed !== undefined) { t.km += s.speed / 1000; t.hasKm = true; }
    const harsh = Math.abs(s.along) > RULES.harshAccel;
    if (harsh && !t.wasHarsh) t.harsh++;
    t.wasHarsh = harsh;
    if (s.moving) t.started = true;
    if (!t.started) return { mood: t.wakeMood, text: t.line };
    let want = isLate(now) ? "soft" : "calm";
    if (s.coolant !== undefined && s.coolant < RULES.coldCoolant) want = "sleepy";
    if (harsh) want = "excited";
    if (Math.abs(s.lateral) > RULES.dizzyLateral) want = "dizzy";
    if (want !== t.mood && t.sec - t.moodAt >= RULES.moodDwellSec) { t.mood = want; t.moodAt = t.sec; }
    return { mood: t.mood, text: null };
  }

  function endTrip(t, now) {
    const m = { ...t.m }, why = [], min = Math.round(t.sec / 60);
    if (t.sec < RULES.minTripSec) return { memory: m, line: "", sound: null, mood: "calm", why: ["不足 2 分钟，不算一趟"] };
    const harshTrip = t.harsh >= RULES.harshEvents, late = isLate(now);
    const record = t.hasKm ? t.km > m.longestKm && t.km >= RULES.recordKm : min > m.longestMin && min >= RULES.recordMin;
    let event = "end", mood = "calm";
    if (isMilestone(t.trips)) { event = "milestoneEnd"; mood = "happy"; why.push(`第 ${t.trips} 次平安到达`); }
    else if (harshTrip) { event = "harshEnd"; mood = "grumpy"; why.push(`检测到 ${t.harsh} 次急加速或急刹，下次启动它会记得`); }
    else if (record) { event = "record"; mood = "happy"; why.push("刷新了最长旅程"); }
    else if (late) { event = "lateEnd"; mood = "soft"; why.push("深夜到达"); }
    else if (t.hadGrudge) { event = "forgiven"; mood = "happy"; why.push("这趟开得平稳，它不记仇了"); }
    else why.push("普通的一次到达");
    const trip = t.hasKm ? `${Math.round(t.km)} 公里` : `${min} 分钟`;
    const line = pickLine(t.cfg, event, { trips: t.trips, trip }, m);
    m.trips = t.trips;
    if (t.hasKm) { m.totalKm += t.km; m.longestKm = Math.max(m.longestKm, t.km); }
    m.longestMin = Math.max(m.longestMin, min);
    if (late) m.lateNights++;
    m.grudge = harshTrip; m.lastParkedAt = now; m.lastLine = line;
    return { memory: m, line, sound: pickSound(t.cfg, event, now), mood, why };
  }

  return { RULES, LINES, PACKS, DAY, newMemory, startTrip, step, endTrip, parseDate };
})();
