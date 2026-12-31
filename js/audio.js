/* =========================================================================
 * audio.js — 純 Web Audio API 程序化音效與背景音樂合成器 (無外部音檔依賴)
 * ========================================================================= */
window.PachinkoAudio = (function () {
  let ctx = null;
  let muted = false;
  let bgmEnabled = true;
  let sfxVolume = 0.75;
  let bgmVolume = 0.40;
  let bgmTimer = null;
  let bgmStep = 0;
  let bgmFever = false;
  let lastPinSound = 0;

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function unlock() {
    ensureCtx();
    if (bgmEnabled && !bgmTimer) startBgmLoop();
  }

  function playTone(freq, duration, type = 'sine', vol = 0.2, slideTo = null, delay = 0) {
    if (muted) return;
    const ac = ensureCtx();
    if (!ac) return;
    const now = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freq), now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
    }
    const peak = Math.max(0.0001, vol * sfxVolume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playLaunch(powerNorm) {
    const base = 160 + powerNorm * 160;
    playTone(base, 0.09, 'triangle', 0.22, base * 2.1);
    playTone(base * 0.6, 0.06, 'sine', 0.14, base * 0.35);
  }

  function playPin(speed = 200, gold = false) {
    const now = performance.now();
    if (now - lastPinSound < 28) return; // 防止過密破音
    lastPinSound = now;
    const intensity = Math.min(1, speed / 420);
    const freq = (gold ? 1680 : 1220) + Math.random() * 480 + intensity * 260;
    playTone(freq, gold ? 0.075 : 0.04, gold ? 'triangle' : 'sine', (gold ? 0.14 : 0.07) * (0.45 + intensity * 0.55));
  }

  function playBumper(combo = 1) {
    const pitch = Math.min(1.8, 1 + (combo - 1) * 0.08);
    playTone(320 * pitch, 0.11, 'square', 0.16, 660 * pitch);
    playTone(640 * pitch, 0.14, 'triangle', 0.18, 920 * pitch, 0.02);
  }

  function playWindmill() {
    playTone(880, 0.05, 'triangle', 0.09, 1080);
  }

  function playTulip(open = true) {
    if (open) {
      playTone(587, 0.1, 'triangle', 0.2);
      playTone(880, 0.14, 'triangle', 0.2, 1175, 0.06);
    } else {
      playTone(659, 0.08, 'sine', 0.16, 987);
    }
  }

  function playStartChucker() {
    playTone(784, 0.08, 'triangle', 0.22);
    playTone(1046, 0.12, 'triangle', 0.22, 1318, 0.055);
  }

  function playAttacker() {
    const notes = [880, 1108, 1318];
    notes.forEach((n, i) => playTone(n, 0.09, 'triangle', 0.18, null, i * 0.045));
  }

  function playSlotTick(fast = false) {
    playTone(fast ? 960 : 720, 0.03, 'square', 0.06);
  }

  function playReelStop(index = 0) {
    const freqs = [440, 554, 659];
    playTone(freqs[index % 3], 0.09, 'triangle', 0.2, freqs[index % 3] * 0.72);
  }

  function playReach() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => playTone(n, 0.18, 'sawtooth', 0.11, n * 1.03, i * 0.09));
  }

  function playHeartbeat() {
    playTone(95, 0.12, 'sine', 0.28, 52);
    playTone(108, 0.11, 'sine', 0.2, 56, 0.14);
  }

  function playMiss() {
    playTone(260, 0.18, 'triangle', 0.12, 170);
  }

  function playJackpot(isSuper = false) {
    const melody = isSuper
      ? [523, 659, 784, 1046, 987, 1046, 1318, 1568]
      : [523, 659, 784, 1046, 1175, 1318];
    melody.forEach((n, i) => {
      playTone(n, 0.22, 'sawtooth', 0.14, null, i * 0.085);
      playTone(n * 0.5, 0.22, 'triangle', 0.14, null, i * 0.085);
    });
  }

  function playSkill() {
    playTone(440, 0.12, 'sine', 0.2, 880);
    playTone(660, 0.2, 'triangle', 0.2, 1320, 0.06);
  }

  function playPurchase() {
    playTone(659, 0.08, 'triangle', 0.18);
    playTone(987, 0.16, 'triangle', 0.2, null, 0.07);
  }

  function playAchievement() {
    [784, 987, 1175, 1568].forEach((n, i) => {
      playTone(n, 0.16, 'triangle', 0.18, null, i * 0.075);
    });
  }

  function playNudge() {
    playTone(130, 0.14, 'square', 0.18, 70);
  }

  function playWheelTick() {
    playTone(1100, 0.03, 'triangle', 0.1);
  }

  // 復古霓虹背景音樂 (正常: 放鬆城市電音 / 確變: 亢奮日系街機!)
  function startBgmLoop() {
    if (bgmTimer) clearInterval(bgmTimer);
    const tick = () => {
      if (!bgmEnabled || muted || !ctx || ctx.state !== 'running') return;
      const ac = ctx;
      const now = ac.currentTime;
      const normalNotes = [261.6, 329.6, 392.0, 493.9, 392.0, 329.6, 293.7, 349.2];
      const feverNotes  = [523.3, 659.3, 784.0, 1046.5, 784.0, 1046.5, 880.0, 1174.7];
      const bassNormal  = [130.8, 130.8, 146.8, 146.8, 164.8, 164.8, 130.8, 110.0];
      const bassFever   = [130.8, 196.0, 146.8, 220.0, 164.8, 246.9, 174.6, 261.6];

      const seq = bgmFever ? feverNotes : normalNotes;
      const bass = bgmFever ? bassFever : bassNormal;
      const n = seq[bgmStep % seq.length];
      const b = bass[bgmStep % bass.length];
      bgmStep++;

      // Lead synth
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = bgmFever ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(n, now);
      const lVol = (bgmFever ? 0.06 : 0.045) * bgmVolume;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, lVol), now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (bgmFever ? 0.14 : 0.22));
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.24);

      // Bass pulse on even beats
      if (bgmStep % 2 === 1 || bgmFever) {
        const bOsc = ac.createOscillator();
        const bGain = ac.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(b, now);
        const bVol = (bgmFever ? 0.1 : 0.07) * bgmVolume;
        bGain.gain.setValueAtTime(0.0001, now);
        bGain.gain.linearRampToValueAtTime(Math.max(0.0001, bVol), now + 0.01);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        bOsc.connect(bGain);
        bGain.connect(ac.destination);
        bOsc.start(now);
        bOsc.stop(now + 0.2);
      }
    };
    bgmTimer = setInterval(tick, bgmFever ? 155 : 275);
  }

  function setFeverMusic(on) {
    if (bgmFever === on) return;
    bgmFever = on;
    if (bgmEnabled) startBgmLoop();
  }

  function setMuted(m) { muted = m; }
  function isMuted() { return muted; }
  function setBgmEnabled(on) {
    bgmEnabled = on;
    if (on) {
      ensureCtx();
      startBgmLoop();
    } else if (bgmTimer) {
      clearInterval(bgmTimer);
      bgmTimer = null;
    }
  }
  function isBgmEnabled() { return bgmEnabled; }
  function setSfxVolume(v) { sfxVolume = Math.max(0, Math.min(1, v)); }
  function setBgmVolume(v) { bgmVolume = Math.max(0, Math.min(1, v)); }

  return {
    unlock,
    playLaunch,
    playPin,
    playBumper,
    playWindmill,
    playTulip,
    playStartChucker,
    playAttacker,
    playSlotTick,
    playReelStop,
    playReach,
    playHeartbeat,
    playMiss,
    playJackpot,
    playSkill,
    playPurchase,
    playAchievement,
    playNudge,
    playWheelTick,
    setFeverMusic,
    setMuted,
    isMuted,
    setBgmEnabled,
    isBgmEnabled,
    setSfxVolume,
    setBgmVolume
  };
})();
