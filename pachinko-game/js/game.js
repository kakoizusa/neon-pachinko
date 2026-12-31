/* =========================================================================
 * game.js — 主遊戲迴圈、高質感 Canvas 渲染、粒子特效、養成系統與 UI 控制
 * ========================================================================= */
(function () {
  const Data = window.PachinkoData;
  const Audio = window.PachinkoAudio;
  const Physics = window.PachinkoPhysics;
  const BOARD = Data.BOARD;
  const SAVE_KEY = 'neon_pachinko_save_v1';

  // ----------------------------- 存檔資料結構 -----------------------------
  function defaultSave() {
    return {
      balls: 350,
      medals: 20,
      score: 0,
      currentMachine: 'sakura',
      upgrades: {},
      prizes: [],
      achievements: [],
      missions: [],
      visitedMachines: ['sakura'],
      stats: {
        launched: 0,
        totalWonBalls: 0,
        totalBonuses: 0,
        maxStreak: 0,
        maxSingleJackpot: 0,
        maxCombo: 1.0,
        bumperHits: 0,
        startHits: 0,
        tulipHits: 0,
        spins: 0,
        skillsUsed: 0
      },
      settings: {
        sfxVolume: 75,
        bgmVolume: 40,
        showGuide: true,
        reduceFlash: false
      }
    };
  }

  let save = loadSave();

  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return defaultSave();
      const parsed = JSON.parse(raw);
      const def = defaultSave();
      return {
        ...def,
        ...parsed,
        upgrades: { ...def.upgrades, ...(parsed.upgrades || {}) },
        stats: { ...def.stats, ...(parsed.stats || {}) },
        settings: { ...def.settings, ...(parsed.settings || {}) }
      };
    } catch {
      return defaultSave();
    }
  }

  function persistSave() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch {
      // ignore quota errors
    }
  }

  // 確保至少有 3 個進行中任務
  function ensureMissions() {
    if (!Array.isArray(save.missions)) save.missions = [];
    while (save.missions.length < 3) {
      const activeIds = save.missions.map(m => m.id);
      const candidates = Data.MISSION_POOL.filter(m => !activeIds.includes(m.id));
      const pool = candidates.length ? candidates : Data.MISSION_POOL;
      const tpl = pool[Math.floor(Math.random() * pool.length)];
      const tier = Math.floor(Math.random() * tpl.targets.length);
      const target = tpl.targets[tier];
      save.missions.push({
        id: tpl.id,
        title: tpl.title.replace('{n}', target),
        progress: 0,
        target,
        rewardBalls: tpl.rewardBalls + tier * 35,
        rewardMedals: tpl.rewardMedals + tier * 6
      });
    }
  }
  ensureMissions();

  // ----------------------------- 即時遊戲狀態 -----------------------------
  let machine = Data.MACHINES.find(m => m.id === save.currentMachine) || Data.MACHINES[0];
  let balls = [];
  let ballQueue = [];
  let particles = [];
  let floatingTexts = [];
  let ambientBits = [];
  let pinFlashes = new Map();
  let bumperFlashes = new Map();
  let windmills = [];
  let tulips = [];
  let movingGate = null;

  let energy = 55;
  let combo = 1.0;
  let comboTimer = 0;
  let streak = 0;

  // 大獎 / 確變狀態
  let mode = 'normal'; // 'normal' | 'bonus' | 'rush'
  let bonusTimer = 0;
  let bonusDuration = 0;
  let rushTimer = 0;
  let rushDuration = 0;
  let attackerOpen = false;
  let attackerFlash = 0;
  let screenFlash = 0;
  let screenFlashColor = '#ffd166';
  let currentBonusPayout = 0;

  // 主動技能狀態
  let magnetTime = 0;
  let burstTime = 0;
  let launchCooldown = 0;
  let plungerAnim = 0;
  let autoShoot = false;
  let holdingLaunch = false;
  let power = 50;

  // 輕推 / Tilt 防作弊機制
  let nudgeCooldown = 0;
  let tiltMeter = 0;
  let tiltLockTime = 0;

  // 轉盤救濟狀態
  let wheelSpinning = false;
  let wheelAngle = 0;

  // 預覽軌跡快取
  let guidePts = Physics.predictLaunchArc(power);
  let lastTime = performance.now();
  let saveTimer = 0;
  let uiSyncTimer = 0;
  let globalTime = 0;
  let eventBannerTimer = 0;

  // DOM 參考
  const $ = id => document.getElementById(id);
  const canvas = $('gameCanvas');
  const ctx = canvas.getContext('2d');
  const cabinetFrame = $('cabinetFrame');
  const powerSlider = $('powerSlider');

  // ----------------------------- 被動加成計算 -----------------------------
  function getUpLv(id) {
    return save.upgrades[id] || 0;
  }

  function getPassiveBonuses() {
    let payoutMult = 1;
    let medalMult = 1;
    let energyMult = 1;
    let specialChance = 0.08 + getUpLv('goldChance') * 0.045;
    let maxCombo = 4.0;
    let luckBonus = getUpLv('luckCharm') * 0.012;

    for (const pid of save.prizes) {
      const p = Data.PRIZES.find(x => x.id === pid);
      if (!p || !p.buff) continue;
      if (p.buff.payoutMult) payoutMult += p.buff.payoutMult;
      if (p.buff.medalMult) medalMult += p.buff.medalMult;
      if (p.buff.energyMult) energyMult += p.buff.energyMult;
      if (p.buff.specialChance) specialChance += p.buff.specialChance;
      if (p.buff.maxCombo) maxCombo += p.buff.maxCombo;
      if (p.buff.luckBonus) luckBonus += p.buff.luckBonus;
    }

    energyMult += getUpLv('energyGain') * 0.18;
    const tulipBonus = getUpLv('tulipValue') * 2;
    const bonusExtraSec = getUpLv('bonusRounds') * 2.5;
    const bonusExtraBalls = getUpLv('bonusRounds') * 15;
    const launchJitter = Math.max(4, 24 - getUpLv('sweetAssist') * 4);

    return {
      payoutMult,
      medalMult,
      energyMult,
      specialChance: Math.min(0.65, specialChance),
      maxCombo,
      luckBonus,
      tulipBonus,
      bonusExtraSec,
      bonusExtraBalls,
      launchJitter
    };
  }

  // ----------------------------- 老虎機引擎 -----------------------------
  const slots = window.PachinkoSlots.create(
    () => machine,
    () => getPassiveBonuses(),
    handleSlotEvent
  );

  function handleSlotEvent(ev, payload) {
    if (ev === 'spinStart') {
      save.stats.spins++;
      advanceMission('spin', 1);
    } else if (ev === 'tick') {
      Audio.playSlotTick(payload.fast);
    } else if (ev === 'reelStop') {
      Audio.playReelStop(payload.index);
    } else if (ev === 'reach') {
      Audio.playReach();
      addLog(`✨ 聽牌 リーチ！【${payload.symbol.char}】期待度上升！`, 'good');
    } else if (ev === 'heartbeat') {
      Audio.playHeartbeat();
    } else if (ev === 'miss') {
      Audio.playMiss();
    } else if (ev === 'jackpot') {
      onJackpot(payload.isSuper, payload.revived, payload.symbol);
    }
  }

  // ----------------------------- 機台初始化 -----------------------------
  function initMachineLayout(m) {
    machine = m;
    windmills = m.windmills.map(w => ({ ...w, angle: 0 }));
    tulips = m.tulips.map(t => ({ ...t, open: false, openTimer: 0, openAnim: 0, cooldown: 0 }));
    movingGate = m.movingGate ? { ...m.movingGate, phase: 0, x: m.movingGate.baseX } : null;
    ambientBits = [];
    for (let i = 0; i < 24; i++) {
      ambientBits.push({
        x: Math.random() * BOARD.W,
        y: Math.random() * BOARD.H,
        r: 2 + Math.random() * 4,
        speed: 18 + Math.random() * 34,
        drift: (Math.random() - 0.5) * 24,
        phase: Math.random() * Math.PI * 2
      });
    }
    pinFlashes.clear();
    bumperFlashes.clear();
    slots.resetMachine();
    $('marqueeText').textContent = m.marquee;
    document.documentElement.style.setProperty('--cabinet-accent', m.theme.accent);
    document.documentElement.style.setProperty('--cabinet-glow', m.tabGlow);

    if (!save.visitedMachines.includes(m.id)) {
      save.visitedMachines.push(m.id);
      checkAchievements();
    }
    renderMachineTabs();
  }

  // ----------------------------- 特殊彈珠佇列 -----------------------------
  function rollBallType() {
    const { specialChance } = getPassiveBonuses();
    if (Math.random() < specialChance) {
      const r = Math.random();
      if (r < 0.55) return 'gold';
      if (r < 0.80) return 'rainbow';
      return 'plasma';
    }
    return 'steel';
  }

  function refillQueue() {
    while (ballQueue.length < 5) {
      ballQueue.push(rollBallType());
    }
  }
  refillQueue();

  // ----------------------------- 發射與大獎邏輯 -----------------------------
  function launchBall(opts = {}) {
    const { free = false, forceType = null, forcePower = null, offsetDelay = 0 } = opts;
    if (tiltLockTime > 0 && !free) return false;
    if (balls.length >= 28) return false; // 防止過多球影響效能

    if (!free && save.balls <= 0) {
      autoShoot = false;
      updateAutoButton();
      toast('鋼珠不足！開啟救濟補給輪盤吧 🎡', 'pink');
      openWheelModal();
      return false;
    }

    if (!free) save.balls -= 1;

    const pwr = forcePower !== null ? forcePower : power;
    const type = forceType || ballQueue.shift() || 'steel';
    if (!forceType) refillQueue();

    const speed = Physics.powerToSpeed(pwr) * (0.985 + Math.random() * 0.03);
    balls.push({
      x: BOARD.LAUNCH_X,
      y: BOARD.LAUNCH_Y - offsetDelay,
      vx: 0,
      vy: -speed,
      r: BOARD.BALL_R,
      rail: 'straight',
      theta: Math.PI,
      railSpeed: speed,
      type,
      dead: false,
      age: 0,
      hitCooldown: 0,
      stuckTimer: 0,
      passedRightGate: false,
      trail: [],
      isSpark: false
    });

    plungerAnim = 1;
    Audio.playLaunch((pwr - 15) / 85);
    save.stats.launched++;
    advanceMission('launch', 1);
    checkAchievements();
    return true;
  }

  function spawnMiniSparkBall(x, y, vx, vy) {
    if (balls.length >= 32) return;
    balls.push({
      x, y, vx, vy,
      r: BOARD.BALL_R * 0.85,
      rail: null,
      theta: 0,
      railSpeed: 0,
      type: 'gold',
      dead: false,
      age: 0,
      hitCooldown: 0.1,
      stuckTimer: 0,
      passedRightGate: false,
      trail: [],
      isSpark: true
    });
  }

  function grantReward(baseBalls, baseMedals, x, y, label = '', color = '#ffd166', ballType = 'steel') {
    const b = getPassiveBonuses();
    const typeMult = ballType === 'gold' ? 2 : ballType === 'rainbow' ? 1.5 : 1;
    const rushMult = mode === 'rush' ? 1.5 : 1;
    const finalBalls = Math.max(1, Math.round(baseBalls * typeMult * b.payoutMult * rushMult * Math.min(2.2, 1 + (combo - 1) * 0.25)));
    const finalMedals = baseMedals > 0 ? Math.max(1, Math.round(baseMedals * b.medalMult)) : 0;

    save.balls += finalBalls;
    save.stats.totalWonBalls += finalBalls;
    save.score += Math.round(finalBalls * 10 * combo);
    if (finalMedals > 0) save.medals += finalMedals;

    if (x != null && y != null) {
      const txt = label ? `${label} +${finalBalls}` : `+${finalBalls}`;
      floatingTexts.push({ x, y, text: txt, color, life: 1.0, vy: -52 });
    }
    checkAchievements();
    return { finalBalls, finalMedals };
  }

  function addEnergy(amount) {
    const { energyMult } = getPassiveBonuses();
    energy = Math.min(100, energy + amount * energyMult);
  }

  function boostCombo(step = 0.25) {
    const { maxCombo } = getPassiveBonuses();
    combo = Math.min(maxCombo, Number((combo + step).toFixed(2)));
    comboTimer = 4.2;
    if (combo > save.stats.maxCombo) save.stats.maxCombo = combo;
    checkAchievements();
  }

  function onJackpot(isSuper, revived, sym) {
    const b = getPassiveBonuses();
    streak++;
    save.stats.totalBonuses++;
    if (streak > save.stats.maxStreak) save.stats.maxStreak = streak;
    advanceMission('bonus', 1);

    const rawBalls = (isSuper ? machine.payout.superBonusBalls : machine.payout.bigBonusBalls) + b.bonusExtraBalls;
    const rawMedals = machine.payout.medalBonus + (isSuper ? 22 : 0) + Math.min(30, streak * 4);
    const { finalBalls, finalMedals } = grantReward(rawBalls, rawMedals, BOARD.CX, BOARD.LCD.y + 40, isSuper ? 'SUPER!' : 'BIG!', '#ffd166', 'steel');
    if (finalBalls > save.stats.maxSingleJackpot) save.stats.maxSingleJackpot = finalBalls;
    currentBonusPayout = finalBalls;

    // 進入大入賞口開放狀態
    mode = 'bonus';
    bonusDuration = (isSuper ? 18 : 13) + b.bonusExtraSec;
    bonusTimer = bonusDuration;
    attackerOpen = true;
    addEnergy(35);

    // 灑出慶祝粒子煙火
    spawnFireworks(BOARD.CX, BOARD.LCD.y + 65, isSuper ? 65 : 42);
    Audio.playJackpot(isSuper);
    Audio.setFeverMusic(true);
    slots.setRush(true);

    if (!save.settings.reduceFlash) {
      screenFlash = 0.85;
      screenFlashColor = isSuper ? '#2de2e6' : '#ffd166';
    }

    const title = isSuper ? '★ SUPER 777 ★' : (revived ? '復活大當たり!!' : 'BIG BONUS!!');
    const sub = `獲得 ${finalBalls} 珠 / ${finalMedals} 獎牌 • 右打ち ▶▶`;
    showEventBanner(title, sub, 2600);
    addLog(`🎰 ${title}【${sym.char}】連莊×${streak} (+${finalBalls}珠 +${finalMedals}牌)`, isSuper ? 'rush' : 'jackpot');

    if (isSuper) unlockAchievement('super777');
    checkAchievements();
    persistSave();
  }

  function finishBonusRound() {
    attackerOpen = false;
    const b = getPassiveBonuses();
    const enterRush = Math.random() < (machine.odds.kakuhenRate + b.luckBonus);
    if (enterRush) {
      mode = 'rush';
      rushDuration = 24 + b.bonusExtraSec;
      rushTimer = rushDuration;
      slots.setRush(true);
      Audio.setFeverMusic(true);
      showEventBanner('確變 RUSH!!', '高機率連莊模式持續！維持右打ち！', 2200);
      addLog(`🔥 突入確變 RUSH！(目前 ${streak} 連莊)`, 'rush');
    } else {
      mode = 'normal';
      streak = 0;
      slots.setRush(false);
      Audio.setFeverMusic(false);
      addLog('回到通常模式，瞄準中央 Start 口繼續挑戰。');
    }
  }

  // ----------------------------- 主動技能 -----------------------------
  function useSkill(skillId) {
    Audio.unlock();
    const sk = Data.SKILLS.find(s => s.id === skillId);
    if (!sk) return;
    if (energy < sk.cost) {
      toast(`能量不足！需要 ⚡${sk.cost}`, 'pink');
      return;
    }

    energy -= sk.cost;
    save.stats.skillsUsed++;
    advanceMission('skill', 1);
    Audio.playSkill();

    if (skillId === 'twinGold') {
      launchBall({ free: true, forceType: 'gold', forcePower: power });
      setTimeout(() => launchBall({ free: true, forceType: 'gold', forcePower: Math.min(98, power + 2) }), 170);
      toast('🪙 發動：黃金雙連彈！', 'cyan');
    } else if (skillId === 'magnet') {
      magnetTime = 6.5;
      toast('🧲 發動：磁力引導場 (6.5秒)！', 'cyan');
    } else if (skillId === 'hotSpin') {
      slots.queueSpin(true);
      toast('🔥 發動：確變預兆！下次必聽牌！', 'pink');
      addLog('🔥 已注入「確變預兆」保留玉！', 'rush');
    } else if (skillId === 'burst') {
      burstTime = 5.0;
      toast('💫 發動：狂熱免費連發 (5秒)！', 'cyan');
    }
    spawnBurst(BOARD.CX, 460, '#2de2e6', 20);
    renderSkills();
  }

  // ----------------------------- 輕推台身 (Nudge / Tilt) -----------------------------
  function triggerNudge() {
    Audio.unlock();
    if (nudgeCooldown > 0 || tiltLockTime > 0) return;
    nudgeCooldown = 1.05;
    tiltMeter += 1;

    cabinetFrame.classList.remove('shake');
    void cabinetFrame.offsetWidth;
    cabinetFrame.classList.add('shake');
    Audio.playNudge();

    const dir = (Math.random() < 0.5 ? -1 : 1);
    for (const b of balls) {
      if (!b.rail) {
        b.vx += dir * 95;
        b.vy -= 130;
      }
    }

    if (tiltMeter >= 4) {
      tiltLockTime = 3.2;
      tiltMeter = 0;
      toast('⚠ 晃動太頻繁！TILT 警戒鎖定 3 秒', 'pink');
    }
  }

  // ----------------------------- 粒子與特效 -----------------------------
  function spawnBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 190;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        r: 2 + Math.random() * 3.5,
        color
      });
    }
  }

  function spawnFireworks(x, y, count = 40) {
    const colors = ['#ffd166', '#ff4d8d', '#2de2e6', '#42f59e', '#ffffff', '#c77dff'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 320;
      particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60,
        life: 0.7 + Math.random() * 0.7,
        maxLife: 1.4,
        r: 2.5 + Math.random() * 4,
        color: colors[i % colors.length]
      });
    }
  }

  function showEventBanner(title, sub, duration = 2200) {
    $('eventBadge').textContent = title;
    $('eventSub').textContent = sub;
    $('eventOverlay').classList.add('show');
    eventBannerTimer = duration / 1000;
  }

  function addLog(text, cls = '') {
    const ul = $('eventLog');
    const li = document.createElement('li');
    if (cls) li.className = cls;
    li.textContent = text;
    ul.prepend(li);
    while (ul.children.length > 25) ul.lastChild.remove();
  }

  function toast(msg, cls = '') {
    const el = document.createElement('div');
    el.className = `toast ${cls}`;
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3300);
  }

  // ----------------------------- 任務與成就 -----------------------------
  function advanceMission(id, amt = 1) {
    let changed = false;
    for (const m of save.missions) {
      if (m.id === id && m.progress < m.target) {
        m.progress = Math.min(m.target, m.progress + amt);
        changed = true;
      }
    }
    if (changed) renderMissions();
  }

  function claimMission(index) {
    const m = save.missions[index];
    if (!m || m.progress < m.target) return;
    save.balls += m.rewardBalls;
    save.medals += m.rewardMedals;
    Audio.playAchievement();
    toast(`✅ 完成任務！獲得 +${m.rewardBalls} 珠 / +${m.rewardMedals} 牌`, 'cyan');
    addLog(`🎯 任務達成：${m.title} (+${m.rewardBalls}珠)`, 'good');
    save.missions.splice(index, 1);
    ensureMissions();
    renderMissions();
    persistSave();
  }

  function unlockAchievement(id) {
    if (save.achievements.includes(id)) return;
    const ach = Data.ACHIEVEMENTS.find(a => a.id === id);
    if (!ach) return;
    save.achievements.push(id);
    save.medals += 10;
    Audio.playAchievement();
    toast(`🏆 成就解鎖：${ach.name} (+10 獎牌)`, 'cyan');
    addLog(`🏆 解鎖成就：${ach.icon} ${ach.name}`, 'jackpot');
    renderMissions();
    persistSave();
  }

  function checkAchievements() {
    if (save.stats.launched >= 1) unlockAchievement('firstLaunch');
    if (save.stats.launched >= 500) unlockAchievement('launch500');
    if (save.stats.totalBonuses >= 1) unlockAchievement('firstBonus');
    if (save.stats.maxStreak >= 3) unlockAchievement('streak3');
    if (save.stats.maxStreak >= 7) unlockAchievement('streak7');
    if (save.stats.maxCombo >= 5) unlockAchievement('combo5');
    if (save.balls >= 1000) unlockAchievement('rich1000');
    if (save.balls >= 3000) unlockAchievement('rich3000');
    if (save.prizes.length >= 3) unlockAchievement('prize3');
    if (save.prizes.length >= Data.PRIZES.length) unlockAchievement('prizeAll');
    if (save.visitedMachines.length >= Data.MACHINES.length) unlockAchievement('allMachines');
  }

  // ----------------------------- 物理碰撞回呼 -----------------------------
  const physicsCallbacks = {
    onRefundBall(b) {
      if (!b.isSpark) {
        save.balls += 1;
        floatingTexts.push({ x: 64, y: 690, text: '退還', color: '#b4a5d6', life: 0.7, vy: -30 });
      }
    },
    onPinHit(b, pin, speed) {
      Audio.playPin(speed, pin.type === 'gold');
      const key = `${pin.x},${pin.y}`;
      pinFlashes.set(key, 1);
      if (pin.type === 'gold') {
        addEnergy(0.7);
        spawnBurst(pin.x, pin.y, '#ffd166', 4);
      }
      if (b.type === 'plasma') {
        addEnergy(1.4);
      }
    },
    onWindmillHit(b, wm) {
      Audio.playWindmill();
      addEnergy(1.2);
      spawnBurst(b.x, b.y, wm.color, 5);
    },
    onBumperHit(b, bmp) {
      boostCombo(0.25);
      Audio.playBumper(combo);
      const key = `${bmp.x},${bmp.y}`;
      bumperFlashes.set(key, 1);
      addEnergy(3.2);
      save.stats.bumperHits++;
      advanceMission('bumper', 1);
      grantReward(bmp.points, 0, bmp.x, bmp.y - 16, '', bmp.color, b.type);
      spawnBurst(bmp.x, bmp.y, bmp.color, 12);

      // 爆裂虹珠特殊效果：撞到保險桿裂變成 2 顆黃金火花珠！
      if (b.type === 'rainbow' && !b.splitDone) {
        b.splitDone = true;
        spawnMiniSparkBall(b.x - 10, b.y + 8, -140, -120);
        spawnMiniSparkBall(b.x + 10, b.y + 8, 140, -120);
        floatingTexts.push({ x: b.x, y: b.y - 26, text: '裂變!', color: '#ff8fab', life: 0.9, vy: -45 });
        spawnFireworks(b.x, b.y, 18);
      }
    },
    onTulipHit(b, tl) {
      const wasOpen = tl.open;
      tl.open = !tl.open;
      tl.openTimer = tl.open ? 9.0 : 0;
      tl.cooldown = 0.25;
      Audio.playTulip(tl.open);
      boostCombo(0.35);
      addEnergy(5);
      save.stats.tulipHits++;
      advanceMission('tulip', 1);
      const extra = getPassiveBonuses().tulipBonus;
      grantReward(tl.payout + extra + (wasOpen ? 4 : 0), 1, tl.x, tl.y - 20, tl.open ? '開放!' : '鬱金香', tl.color, b.type);
      spawnBurst(tl.x, tl.y, tl.color, 14);
    },
    onRightGatePass(b) {
      Audio.playStartChucker();
      boostCombo(0.2);
      addEnergy(3.5);
      grantReward(machine.payout.rightGate, mode !== 'normal' ? 1 : 0, BOARD.RIGHT_GATE.x, BOARD.RIGHT_GATE.y - 14, '右打ち!', '#ffd166', b.type);
      spawnBurst(BOARD.RIGHT_GATE.x, BOARD.RIGHT_GATE.y, '#ffd166', 10);
      // 給予輕微向左下方加速度，讓鋼珠更容易灌進開啟的大入賞口！
      if (attackerOpen) {
        b.vx = Math.min(b.vx, -120);
      }
    },
    onStartChuckerHit(b) {
      Audio.playStartChucker();
      boostCombo(0.3);
      addEnergy(6.5);
      save.stats.startHits++;
      advanceMission('start', 1);
      const extra = Math.floor(getPassiveBonuses().tulipBonus * 0.5);
      grantReward(machine.payout.start + extra, 0, BOARD.START_CHUCKER.x, BOARD.START_CHUCKER.y - 18, 'START!', '#42f59e', b.type);
      slots.queueSpin(false);
      spawnBurst(BOARD.START_CHUCKER.x, BOARD.START_CHUCKER.y, '#42f59e', 14);
    },
    onAttackerHit(b) {
      Audio.playAttacker();
      attackerFlash = 1;
      boostCombo(0.4);
      addEnergy(4.5);
      const extra = getPassiveBonuses().tulipBonus;
      grantReward(machine.payout.attacker + extra, 2, BOARD.ATTACKER.x, BOARD.ATTACKER.y - 22, '大入賞!', '#ffd166', b.type);
      spawnBurst(BOARD.ATTACKER.x, BOARD.ATTACKER.y, '#ffd166', 18);
    },
    onDrain() {
      // 流出不扣分，保持流暢節奏
    }
  };

  // ----------------------------- 更新迴圈 -----------------------------
  function update(dt) {
    globalTime += dt;

    // 能量與連擊衰減
    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) combo = 1.0;
    }

    // 技能與冷卻
    if (magnetTime > 0) magnetTime = Math.max(0, magnetTime - dt);
    if (burstTime > 0) {
      burstTime = Math.max(0, burstTime - dt);
      if (launchCooldown <= 0) {
        const optimal = mode !== 'normal' ? 86 : 50;
        launchBall({ free: true, forcePower: optimal + (Math.random() - 0.5) * 8 });
        launchCooldown = 0.14;
      }
    }
    if (nudgeCooldown > 0) nudgeCooldown = Math.max(0, nudgeCooldown - dt);
    if (tiltLockTime > 0) tiltLockTime = Math.max(0, tiltLockTime - dt);
    if (tiltMeter > 0) tiltMeter = Math.max(0, tiltMeter - dt * 0.42);
    if (plungerAnim > 0) plungerAnim = Math.max(0, plungerAnim - dt * 6);
    if (attackerFlash > 0) attackerFlash = Math.max(0, attackerFlash - dt * 3);
    if (screenFlash > 0) screenFlash = Math.max(0, screenFlash - dt * 2.2);

    if (eventBannerTimer > 0) {
      eventBannerTimer -= dt;
      if (eventBannerTimer <= 0) {
        $('eventOverlay').classList.remove('show');
      }
    }

    // 發射連發計時
    if (launchCooldown > 0) launchCooldown -= dt;
    if ((holdingLaunch || autoShoot) && launchCooldown <= 0 && burstTime <= 0) {
      if (launchBall()) {
        launchCooldown = mode === 'bonus' ? 0.19 : 0.25;
      } else {
        launchCooldown = 0.3;
      }
    }

    // 大獎與確變模式計時
    if (mode === 'bonus') {
      bonusTimer -= dt;
      if (bonusTimer <= 0) {
        finishBonusRound();
      }
    } else if (mode === 'rush') {
      rushTimer -= dt;
      if (rushTimer <= 0) {
        mode = 'normal';
        streak = 0;
        slots.setRush(false);
        Audio.setFeverMusic(false);
        addLog('確變 RUSH 結束，期待下次大爆發！');
      }
    }

    // 物理步進
    Physics.step(
      {
        balls,
        machine,
        windmills,
        tulips,
        movingGate,
        attackerOpen,
        magnetTime,
        launchJitter: getPassiveBonuses().launchJitter
      },
      dt,
      physicsCallbacks
    );

    // 老虎機步進
    slots.update(dt);

    // 背景裝飾粒子
    for (const bit of ambientBits) {
      bit.phase += dt * 1.4;
      bit.y += bit.speed * dt;
      bit.x += Math.sin(bit.phase) * bit.drift * dt;
      if (bit.y > BOARD.H + 10) {
        bit.y = -10;
        bit.x = Math.random() * BOARD.W;
      }
    }

    // 閃光與粒子
    for (const [k, v] of pinFlashes.entries()) {
      const nv = v - dt * 5;
      if (nv <= 0) pinFlashes.delete(k);
      else pinFlashes.set(k, nv);
    }
    for (const [k, v] of bumperFlashes.entries()) {
      const nv = v - dt * 4.5;
      if (nv <= 0) bumperFlashes.delete(k);
      else bumperFlashes.set(k, nv);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += 320 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const f = floatingTexts[i];
      f.life -= dt * 1.1;
      if (f.life <= 0) {
        floatingTexts.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      f.vy *= 0.94;
    }

    // 定期同步 UI 與存檔
    uiSyncTimer += dt;
    if (uiSyncTimer >= 0.08) {
      uiSyncTimer = 0;
      syncHud();
    }
    saveTimer += dt;
    if (saveTimer >= 4.0) {
      saveTimer = 0;
      persistSave();
    }
  }

  // ----------------------------- Canvas 繪製 -----------------------------
  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderBoard() {
    const t = machine.theme;
    ctx.clearRect(0, 0, BOARD.W, BOARD.H);

    // 1. 主背景漸層 (確變/大獎時脈動發光!)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, BOARD.H);
    if (mode === 'bonus' || mode === 'rush') {
      const pulse = 0.5 + 0.5 * Math.sin(globalTime * 6);
      bgGrad.addColorStop(0, mode === 'rush' ? '#4a0e3d' : '#52220d');
      bgGrad.addColorStop(0.5, pulse > 0.5 ? '#2d0c3f' : '#1b0d30');
      bgGrad.addColorStop(1, '#0c0618');
    } else {
      bgGrad.addColorStop(0, t.bgTop);
      bgGrad.addColorStop(0.55, t.bgMid);
      bgGrad.addColorStop(1, t.bgBot);
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, BOARD.W, BOARD.H);

    // 2. 主題裝飾背景圖騰
    ctx.save();
    ctx.globalAlpha = mode !== 'normal' ? 0.35 : 0.18;
    const rad = ctx.createRadialGradient(BOARD.CX, 300, 10, BOARD.CX, 300, 260);
    rad.addColorStop(0, mode === 'rush' ? '#ff4d8d' : t.accent);
    rad.addColorStop(1, 'transparent');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, BOARD.W, BOARD.H);

    // 裝飾性同心光環
    ctx.strokeStyle = t.accent2;
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(BOARD.CX, 290, 90 + i * 58, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 主題浮游物 (櫻花/晶片/氣泡)
    for (const bit of ambientBits) {
      ctx.fillStyle = t.accent;
      ctx.beginPath();
      if (t.pattern === 'sakura') {
        ctx.ellipse(bit.x, bit.y, bit.r, bit.r * 0.55, bit.phase, 0, Math.PI * 2);
      } else if (t.pattern === 'cyber') {
        ctx.rect(bit.x - bit.r * 0.5, bit.y - bit.r * 0.5, bit.r, bit.r);
      } else {
        ctx.arc(bit.x, bit.y, bit.r * 0.85, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();

    // 3. 外圈發射軌道 & 金屬飾邊
    // 軌道底槽
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.lineWidth = BOARD.R_OUTER - BOARD.R_INNER;
    ctx.beginPath();
    ctx.moveTo(BOARD.LAUNCH_X, BOARD.LAUNCH_Y + 26);
    ctx.lineTo(BOARD.LAUNCH_X, BOARD.ARC_CY);
    ctx.arc(BOARD.ARC_CX, BOARD.ARC_CY, (BOARD.R_OUTER + BOARD.R_INNER) * 0.5, Math.PI, Math.PI * 1.29);
    ctx.stroke();

    // 外圈高亮框線
    ctx.strokeStyle = mode !== 'normal' ? '#ffd166' : t.railColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(14, 758);
    ctx.lineTo(14, BOARD.ARC_CY);
    ctx.arc(BOARD.ARC_CX, BOARD.ARC_CY, BOARD.R_OUTER, Math.PI, Math.PI * 2);
    ctx.lineTo(526, 758);
    ctx.stroke();

    // 內軌隔牆
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255, 224, 150, 0.82)';
    ctx.beginPath();
    ctx.moveTo(46, 740);
    ctx.lineTo(46, BOARD.ARC_CY);
    ctx.arc(BOARD.ARC_CX, BOARD.ARC_CY, BOARD.R_INNER, Math.PI, BOARD.INNER_END_ANGLE);
    ctx.stroke();

    // 逆流防止小旗門
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 2.5;
    const ex = BOARD.ARC_CX + Math.cos(BOARD.INNER_END_ANGLE) * BOARD.R_INNER;
    const ey = BOARD.ARC_CY + Math.sin(BOARD.INNER_END_ANGLE) * BOARD.R_INNER;
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex + 16, ey - 14);
    ctx.stroke();

    // 右打ち獎勵通道導引板與閃爍箭頭
    ctx.strokeStyle = mode !== 'normal' ? '#ffd166' : 'rgba(255,209,102,0.5)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(456, 250);
    ctx.lineTo(456, 360);
    ctx.moveTo(524, 428);
    ctx.lineTo(424, 575);
    ctx.stroke();

    if (mode !== 'normal') {
      ctx.save();
      ctx.fillStyle = `rgba(255, 209, 102, ${0.4 + 0.5 * Math.sin(globalTime * 10)})`;
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('▼', 490, 295);
      ctx.fillText('▼', 490, 325);
      ctx.fillText('▼', 490, 355);
      ctx.restore();
    }

    // 右打ち獎勵閘門
    const rg = BOARD.RIGHT_GATE;
    ctx.fillStyle = mode !== 'normal' ? 'rgba(255, 209, 102, 0.28)' : 'rgba(45, 226, 230, 0.14)';
    roundRectPath(rg.x - rg.w * 0.5, rg.y - 10, rg.w, 20, 8);
    ctx.fill();
    ctx.strokeStyle = mode !== 'normal' ? '#ffd166' : '#2de2e6';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('右門', rg.x, rg.y + 4);

    // 底部傾斜導流槽 → OUT Drain
    ctx.strokeStyle = 'rgba(255, 214, 128, 0.72)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(46, 706);
    ctx.lineTo(240, 774);
    ctx.moveTo(526, 706);
    ctx.lineTo(332, 774);
    ctx.stroke();

    // OUT 口標記
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    roundRectPath(240, 766, 92, 26, 6);
    ctx.fill();
    ctx.fillStyle = '#8b7da8';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('OUT', BOARD.CX, 783);

    // 左下發射彈簧活塞動畫
    const pistonY = BOARD.LAUNCH_Y + 14 + plungerAnim * 18;
    ctx.fillStyle = '#ffd166';
    roundRectPath(BOARD.LAUNCH_X - 10, pistonY, 20, 12, 4);
    ctx.fill();
    ctx.strokeStyle = '#d4a373';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(BOARD.LAUNCH_X, pistonY + 12);
    ctx.lineTo(BOARD.LAUNCH_X, 766);
    ctx.stroke();
    ctx.restore();

    // 4. 發射導引虛線預覽
    if (save.settings.showGuide && guidePts.length > 1) {
      ctx.save();
      const inRight = power >= 75 && power <= 95;
      const inCenter = power >= 44 && power <= 58;
      ctx.strokeStyle = inRight
        ? 'rgba(255, 209, 102, 0.65)'
        : inCenter
          ? 'rgba(66, 245, 158, 0.62)'
          : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.moveTo(guidePts[0].x, guidePts[0].y);
      for (let i = 1; i < guidePts.length; i++) {
        ctx.lineTo(guidePts[i].x, guidePts[i].y);
      }
      ctx.stroke();
      const last = guidePts[guidePts.length - 1];
      ctx.setLineDash([]);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. 磁力引導場視覺波紋
    if (magnetTime > 0) {
      const tx = attackerOpen ? BOARD.ATTACKER.x : BOARD.START_CHUCKER.x;
      const ty = attackerOpen ? BOARD.ATTACKER.y : BOARD.START_CHUCKER.y;
      ctx.save();
      const rPulse = 40 + ((globalTime * 110) % 150);
      ctx.strokeStyle = `rgba(45, 226, 230, ${1 - rPulse / 190})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(tx, ty, rPulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 6. 中央 LCD 老虎機顯示屏
    renderLcdSlot();

    // 7. 移動擋板
    if (movingGate && movingGate.active) {
      ctx.save();
      ctx.fillStyle = '#ff9f1c';
      ctx.shadowColor = '#ff9f1c';
      ctx.shadowBlur = 10;
      roundRectPath(movingGate.x - movingGate.w * 0.5, movingGate.y - movingGate.h * 0.5, movingGate.w, movingGate.h, 5);
      ctx.fill();
      ctx.strokeStyle = '#fff3c4';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 8. 鬱金香入賞口 (會隨狀態張開翅膀!)
    for (const tl of tulips) {
      const halfW = (tl.w + (tl.openW - tl.w) * tl.openAnim) * 0.5;
      ctx.save();
      ctx.translate(tl.x, tl.y);
      // 左/右花瓣翼
      const tilt = 0.25 + tl.openAnim * 0.72;
      ctx.strokeStyle = tl.open ? '#ffd166' : tl.color;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-14, 10);
      ctx.lineTo(-14 - Math.sin(tilt) * 20, -10);
      ctx.moveTo(14, 10);
      ctx.lineTo(14 + Math.sin(tilt) * 20, -10);
      ctx.stroke();
      // 內部槽
      ctx.fillStyle = tl.open ? 'rgba(255, 209, 102, 0.35)' : 'rgba(255, 255, 255, 0.1)';
      roundRectPath(-halfW + 4, -8, (halfW - 4) * 2, 18, 6);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(tl.open ? '開!' : '花', 0, 5);
      ctx.restore();
    }

    // 9. Start Chucker (ヘソ入賞口)
    const sc = BOARD.START_CHUCKER;
    ctx.save();
    const scGlow = 0.5 + 0.5 * Math.sin(globalTime * 5);
    ctx.shadowColor = '#42f59e';
    ctx.shadowBlur = 12 + scGlow * 8;
    ctx.fillStyle = 'rgba(22, 68, 56, 0.9)';
    roundRectPath(sc.x - sc.w * 0.5, sc.y - 12, sc.w, 26, 8);
    ctx.fill();
    ctx.strokeStyle = '#42f59e';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#e6fff5';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('START', sc.x, sc.y + 4);
    ctx.restore();

    // 10. 大入賞口 (Attacker Gate)
    const att = BOARD.ATTACKER;
    ctx.save();
    if (attackerOpen) {
      ctx.shadowColor = '#ffd166';
      ctx.shadowBlur = 18 + attackerFlash * 20;
      ctx.fillStyle = attackerFlash > 0.2 ? '#fff3b0' : 'rgba(130, 52, 8, 0.9)';
      roundRectPath(att.x - att.w * 0.5, att.y - 12, att.w, 26, 9);
      ctx.fill();
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.fillStyle = attackerFlash > 0.2 ? '#1f1000' : '#fff8dc';
      ctx.font = '900 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('★ 大入賞口 開放中 ★', att.x, att.y + 5);
    } else {
      ctx.fillStyle = 'rgba(28, 22, 42, 0.85)';
      roundRectPath(att.x - att.w * 0.5, att.y - 9, att.w, 20, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('大入賞口 (BONUS時開放)', att.x, att.y + 4);
    }
    ctx.restore();

    // 11. 鋼釘陣列
    for (const pin of machine.pins) {
      const key = `${pin.x},${pin.y}`;
      const fl = pinFlashes.get(key) || 0;
      ctx.save();
      if (fl > 0 || pin.type === 'gold') {
        ctx.shadowColor = pin.type === 'gold' ? '#ffd166' : t.pinGlow;
        ctx.shadowBlur = fl > 0 ? 12 : 6;
      }
      ctx.fillStyle = fl > 0.2 ? '#ffffff' : (pin.type === 'gold' ? '#ffd166' : t.pinFill);
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, pin.r + fl * 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.arc(pin.x - pin.r * 0.3, pin.y - pin.r * 0.3, pin.r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 12. 彈力保險桿
    for (const bmp of machine.bumpers) {
      const key = `${bmp.x},${bmp.y}`;
      const fl = bumperFlashes.get(key) || 0;
      ctx.save();
      const radB = bmp.r + fl * 4;
      ctx.shadowColor = bmp.color;
      ctx.shadowBlur = 14 + fl * 14;
      const g = ctx.createRadialGradient(bmp.x - 4, bmp.y - 4, 2, bmp.x, bmp.y, radB);
      g.addColorStop(0, '#fff');
      g.addColorStop(0.45, bmp.color);
      g.addColorStop(1, '#1a0a2a');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bmp.x, bmp.y, radB, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`+${bmp.points}`, bmp.x, bmp.y + 4);
      ctx.restore();
    }

    // 13. 旋轉風車
    for (const wm of windmills) {
      ctx.save();
      ctx.translate(wm.x, wm.y);
      ctx.rotate(wm.angle);
      ctx.strokeStyle = wm.color;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI * 0.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * wm.r, Math.sin(a) * wm.r);
        ctx.stroke();
      }
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 14. 鋼珠與拖尾
    for (const b of balls) {
      // 拖尾
      if (b.trail && b.trail.length > 1 && !b.rail) {
        for (let i = 0; i < b.trail.length; i++) {
          const p = b.trail[i];
          const alpha = (i / b.trail.length) * (b.type === 'steel' ? 0.16 : 0.35);
          ctx.fillStyle = b.type === 'gold'
            ? `rgba(255, 209, 102, ${alpha})`
            : b.type === 'rainbow'
              ? `rgba(255, 110, 180, ${alpha})`
              : b.type === 'plasma'
                ? `rgba(45, 226, 230, ${alpha})`
                : `rgba(220, 235, 255, ${alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, b.r * (0.4 + 0.5 * (i / b.trail.length)), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 球體金屬光澤
      ctx.save();
      const grad = ctx.createRadialGradient(b.x - 3.2, b.y - 3.5, 1, b.x, b.y, b.r);
      if (b.type === 'gold') {
        grad.addColorStop(0, '#fffbe6');
        grad.addColorStop(0.45, '#ffd166');
        grad.addColorStop(1, '#9e6200');
        ctx.shadowColor = '#ffd166';
        ctx.shadowBlur = 10;
      } else if (b.type === 'rainbow') {
        const hue = (globalTime * 220) % 360;
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.5, `hsl(${hue}, 95%, 65%)`);
        grad.addColorStop(1, `hsl(${(hue + 140) % 360}, 90%, 40%)`);
        ctx.shadowColor = `hsl(${hue}, 95%, 65%)`;
        ctx.shadowBlur = 12;
      } else if (b.type === 'plasma') {
        grad.addColorStop(0, '#eaffff');
        grad.addColorStop(0.5, '#2de2e6');
        grad.addColorStop(1, '#3b28cc');
        ctx.shadowColor = '#2de2e6';
        ctx.shadowBlur = 12;
      } else {
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.4, '#d8e2ec');
        grad.addColorStop(0.85, '#6c7a89');
        grad.addColorStop(1, '#2c3e50');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 15. 粒子與浮動分數
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const f of floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, f.life * 1.3);
      ctx.font = '900 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 3;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    // 16. 大獎螢幕閃光
    if (screenFlash > 0) {
      ctx.save();
      ctx.globalAlpha = screenFlash * 0.45;
      ctx.fillStyle = screenFlashColor;
      ctx.fillRect(0, 0, BOARD.W, BOARD.H);
      ctx.restore();
    }
  }

  function renderLcdSlot() {
    const lcd = BOARD.LCD;
    const s = slots.getRenderState();
    const theme = machine.theme;

    ctx.save();
    // 頂部三角導流屋簷
    ctx.beginPath();
    ctx.moveTo(lcd.x + 12, lcd.y + 4);
    ctx.lineTo(BOARD.CX, lcd.y - 20);
    ctx.lineTo(lcd.x + lcd.w - 12, lcd.y + 4);
    ctx.closePath();
    ctx.fillStyle = s.state === 'reach' || s.state === 'jackpot' ? '#ffd166' : theme.accent;
    ctx.fill();
    ctx.strokeStyle = '#fff3c4';
    ctx.lineWidth = 2;
    ctx.stroke();

    // LCD 外框光暈
    const borderCol = s.state === 'jackpot'
      ? (Math.floor(globalTime * 14) % 2 ? '#ffd166' : '#ff4d8d')
      : s.state === 'reach'
        ? '#ffd166'
        : mode === 'rush'
          ? '#ff4d8d'
          : theme.accent;
    ctx.shadowColor = borderCol;
    ctx.shadowBlur = s.state === 'reach' || s.state === 'jackpot' ? 24 : 12;
    roundRectPath(lcd.x, lcd.y, lcd.w, lcd.h, lcd.r);
    ctx.fillStyle = theme.lcdBg;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = borderCol;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 裁切內部螢幕
    ctx.save();
    roundRectPath(lcd.x + 6, lcd.y + 6, lcd.w - 12, lcd.h - 12, lcd.r - 4);
    ctx.clip();

    // 螢幕底光
    const scrGrad = ctx.createLinearGradient(0, lcd.y, 0, lcd.y + lcd.h);
    if (s.state === 'jackpot') {
      scrGrad.addColorStop(0, '#5a1848');
      scrGrad.addColorStop(1, '#2c0a3a');
    } else if (s.state === 'reach') {
      scrGrad.addColorStop(0, '#3d1c0c');
      scrGrad.addColorStop(1, '#1a0c24');
    } else {
      scrGrad.addColorStop(0, '#140c29');
      scrGrad.addColorStop(1, '#090616');
    }
    ctx.fillStyle = scrGrad;
    ctx.fillRect(lcd.x, lcd.y, lcd.w, lcd.h);

    // 三道捲軸窗格
    const colW = (lcd.w - 28) / 3;
    const baseY = lcd.y + lcd.h * 0.52;
    for (let i = 0; i < 3; i++) {
      const cx = lcd.x + 14 + colW * (i + 0.5);
      // 格框背景
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRectPath(cx - colW * 0.44, lcd.y + 26, colW * 0.88, 74, 8);
      ctx.fill();
      ctx.strokeStyle = (s.state === 'reach' && i === 1)
        ? '#ffd166'
        : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = (s.state === 'reach' && i === 1) ? 2.5 : 1;
      ctx.stroke();

      const sym = s.symbols[s.reels[i]] || s.symbols[0];
      const offsetY = s.stopped[i] ? 0 : (s.reelOffsets[i] - 0.5) * 44;
      ctx.font = sym.char.length > 1 ? '900 22px sans-serif' : '900 38px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = sym.color;
      ctx.shadowColor = sym.color;
      ctx.shadowBlur = s.state === 'jackpot' ? 16 : 6;
      ctx.fillText(sym.char, cx, baseY + offsetY);
      ctx.shadowBlur = 0;
    }

    // 保留玉指示燈 (LCD 下緣)
    for (let i = 0; i < s.maxReserve; i++) {
      const rx = BOARD.CX - 27 + i * 18;
      const ry = lcd.y + lcd.h - 16;
      ctx.beginPath();
      ctx.arc(rx, ry, 5, 0, Math.PI * 2);
      if (i < s.reserve) {
        ctx.fillStyle = (s.hotReserve && i === s.reserve - 1) ? '#ff4d8d' : '#ffd166';
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
      }
      ctx.fill();
    }

    // 狀態字幕條 (LCD 上緣)
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(lcd.x, lcd.y + 6, lcd.w, 18);
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = s.flashColor || '#c9bdf0';
    ctx.fillText(
      s.bannerText || (mode === 'rush' ? '⚡ RUSH 高速中' : `${machine.name}`),
      BOARD.CX,
      lcd.y + 15
    );

    // 玻璃反光斜條
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.moveTo(lcd.x, lcd.y);
    ctx.lineTo(lcd.x + 70, lcd.y);
    ctx.lineTo(lcd.x + 20, lcd.y + lcd.h);
    ctx.lineTo(lcd.x, lcd.y + lcd.h);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  // ----------------------------- UI 渲染與同步 -----------------------------
  function syncHud() {
    $('uiBalls').textContent = save.balls.toLocaleString();
    $('uiMedals').textContent = save.medals.toLocaleString();
    $('uiStreak').textContent = streak;
    $('uiScore').textContent = save.score.toLocaleString();
    $('uiCombo').textContent = `x${combo.toFixed(1)}`;
    $('uiEnergy').textContent = Math.floor(energy);
    $('energyBarFill').style.width = `${energy}%`;

    // Mode card
    const mc = $('modeCard');
    mc.classList.toggle('bonus', mode === 'bonus');
    mc.classList.toggle('rush', mode === 'rush');
    cabinetFrame.classList.toggle('fever-glow', mode !== 'normal');
    $('rightShootSign').classList.toggle('show', mode !== 'normal');
    $('sweetSpotBand').classList.toggle('right-mode', mode !== 'normal');
    const band = $('sweetSpotBand');
    if (mode !== 'normal') {
      band.style.left = '70.6%';
      band.style.width = '23.5%';
    } else {
      band.style.left = '34.1%';
      band.style.width = '16.5%';
    }

    if (mode === 'bonus') {
      $('modeName').textContent = 'BIG BONUS 開放中';
      $('modeRound').textContent = `${Math.ceil(bonusTimer)}s`;
      $('modeTip').textContent = '快調高力道「右打ち (75–95%)」灌入大入賞口！';
      $('modeBarWrap').classList.add('show');
      $('modeBarFill').style.width = `${(bonusTimer / bonusDuration) * 100}%`;
    } else if (mode === 'rush') {
      $('modeName').textContent = '確變 RUSH!!';
      $('modeRound').textContent = `${Math.ceil(rushTimer)}s`;
      $('modeTip').textContent = '大獎率狂飆！維持「右打ち」繼續連莊！';
      $('modeBarWrap').classList.add('show');
      $('modeBarFill').style.width = `${(rushTimer / rushDuration) * 100}%`;
    } else {
      $('modeName').textContent = '通常模式';
      $('modeRound').textContent = '';
      $('modeTip').textContent = '瞄準綠色區間 (44–58%) 擊中中央 Start 入賞口';
      $('modeBarWrap').classList.remove('show');
    }

    // 保留玉指示
    const rs = slots.getRenderState();
    const orbEls = $('reserveOrbs').children;
    for (let i = 0; i < orbEls.length; i++) {
      orbEls[i].className = 'orb';
      if (i < rs.reserve) {
        orbEls[i].classList.add(rs.hotReserve && i === rs.reserve - 1 ? 'hot' : 'filled');
      }
    }

    // Nudge & Tilt
    $('nudgeCooldownBar').style.width = `${Math.min(100, (nudgeCooldown / 1.05) * 100)}%`;
    $('tiltWarning').classList.toggle('show', tiltLockTime > 0);

    // 彈珠佇列
    const qEl = $('ballQueue');
    qEl.innerHTML = ballQueue.map((t, idx) =>
      `<div class="queue-ball ${t} ${idx === 0 ? 'first' : ''}" title="${t}"></div>`
    ).join('');

    // 更新技能按鈕可用狀態
    const skillBtns = $('skillsList').querySelectorAll('.skill-btn');
    Data.SKILLS.forEach((sk, idx) => {
      const btn = skillBtns[idx];
      if (!btn) return;
      btn.disabled = energy < sk.cost;
      btn.classList.toggle('active-effect',
        (sk.id === 'magnet' && magnetTime > 0) || (sk.id === 'burst' && burstTime > 0));
    });

    // 更新力道區間標籤
    updatePowerLabel();

    // 即時更新當前開啟的商店/景品按鈕可用狀態 (無重建 DOM)
    if ($('pane-upgrades').classList.contains('active')) {
      $('upgradesList').querySelectorAll('[data-up]').forEach(btn => {
        const u = Data.UPGRADES.find(x => x.id === btn.dataset.up);
        if (!u) return;
        const lv = getUpLv(u.id);
        if (lv >= u.maxLv) { btn.disabled = true; return; }
        const cost = Math.round(u.baseCost * Math.pow(u.costScale, lv));
        btn.disabled = u.currency === 'medals' ? save.medals < cost : save.balls < cost;
      });
    } else if ($('pane-prizes').classList.contains('active')) {
      $('prizesList').querySelectorAll('[data-prize]').forEach(btn => {
        const p = Data.PRIZES.find(x => x.id === btn.dataset.prize);
        if (!p) return;
        btn.disabled = save.prizes.includes(p.id) || save.medals < p.cost;
      });
    }
  }

  function updatePowerLabel() {
    $('uiPower').textContent = `${power}%`;
    const lbl = $('powerZoneLabel');
    lbl.className = 'power-zone';
    if (power >= 75 && power <= 95) {
      lbl.textContent = '右打ち獎勵通道';
      lbl.classList.add('right');
    } else if (power >= 44 && power <= 58) {
      lbl.textContent = '中央 Sweet Spot';
    } else if (power < 37) {
      lbl.textContent = '力道偏弱 (易退回)';
      lbl.classList.add('weak');
    } else if (power > 95) {
      lbl.textContent = '滿力極速右翼';
      lbl.classList.add('right');
    } else {
      lbl.textContent = '偏左 / 偏右軌道';
      lbl.classList.add('weak');
    }
  }

  function renderMachineTabs() {
    const wrap = $('machineTabs');
    wrap.innerHTML = '';
    for (const m of Data.MACHINES) {
      const btn = document.createElement('button');
      btn.className = `machine-tab ${m.id === machine.id ? 'active' : ''}`;
      btn.style.setProperty('--tab-c1', m.tabC1);
      btn.style.setProperty('--tab-c2', m.tabC2);
      btn.style.setProperty('--tab-glow', m.tabGlow);
      btn.innerHTML = `<span>${m.icon}</span><span>${m.name}</span>`;
      btn.addEventListener('click', () => {
        if (machine.id === m.id) return;
        Audio.unlock();
        Audio.playPurchase();
        save.currentMachine = m.id;
        balls = [];
        initMachineLayout(m);
        toast(`已切換機台：${m.icon} ${m.name}`, 'cyan');
        persistSave();
      });
      wrap.appendChild(btn);
    }
  }

  function renderSkills() {
    const wrap = $('skillsList');
    wrap.innerHTML = Data.SKILLS.map(sk => `
      <button class="skill-btn" data-skill="${sk.id}" title="${sk.desc}">
        <span class="skill-key">${sk.key}</span>
        <div class="skill-title"><span>${sk.icon}</span><span>${sk.name}</span></div>
        <div class="skill-meta"><span class="skill-cost">⚡${sk.cost}</span> • ${sk.desc}</div>
      </button>
    `).join('');
    wrap.querySelectorAll('.skill-btn').forEach(btn => {
      btn.addEventListener('click', () => useSkill(btn.dataset.skill));
    });
  }

  function renderUpgrades() {
    const wrap = $('upgradesList');
    wrap.innerHTML = Data.UPGRADES.map(u => {
      const lv = getUpLv(u.id);
      const maxed = lv >= u.maxLv;
      const cost = Math.round(u.baseCost * Math.pow(u.costScale, lv));
      const curLabel = u.currency === 'medals' ? '牌' : '珠';
      const canAfford = !maxed && (u.currency === 'medals' ? save.medals >= cost : save.balls >= cost);
      return `
        <div class="shop-item">
          <div class="shop-item-info">
            <div class="shop-item-title">${u.icon} ${u.name} <span class="shop-item-lv">Lv.${lv}/${u.maxLv}</span></div>
            <div class="shop-item-desc">${u.desc}</div>
          </div>
          <button class="buy-btn ${u.currency === 'medals' ? 'medal' : ''}" data-up="${u.id}" ${!canAfford ? 'disabled' : ''}>
            ${maxed ? '已滿級' : `${cost} ${curLabel}`}
          </button>
        </div>
      `;
    }).join('');
    wrap.querySelectorAll('[data-up]').forEach(btn => {
      btn.addEventListener('click', () => buyUpgrade(btn.dataset.up));
    });
  }

  function buyUpgrade(id) {
    Audio.unlock();
    const u = Data.UPGRADES.find(x => x.id === id);
    if (!u) return;
    const lv = getUpLv(id);
    if (lv >= u.maxLv) return;
    const cost = Math.round(u.baseCost * Math.pow(u.costScale, lv));
    if (u.currency === 'medals') {
      if (save.medals < cost) return;
      save.medals -= cost;
    } else {
      if (save.balls < cost) return;
      save.balls -= cost;
    }
    save.upgrades[id] = lv + 1;
    Audio.playPurchase();
    toast(`✨ ${u.name} 升至 Lv.${lv + 1}！`, 'cyan');
    renderUpgrades();
    persistSave();
  }

  function renderPrizes() {
    $('prizeProgress').textContent = `已收集 ${save.prizes.length} / ${Data.PRIZES.length}`;
    const wrap = $('prizesList');
    wrap.innerHTML = Data.PRIZES.map(p => {
      const owned = save.prizes.includes(p.id);
      const canBuy = !owned && save.medals >= p.cost;
      return `
        <div class="prize-card ${owned ? 'owned' : ''}">
          <div class="prize-icon">${p.icon}</div>
          <div class="prize-name">${p.name}</div>
          <div class="prize-buff">${p.buffText}</div>
          <button class="buy-btn medal" data-prize="${p.id}" ${!canBuy ? 'disabled' : ''}>
            ${owned ? '✓ 已擁有' : `${p.cost} 獎牌`}
          </button>
        </div>
      `;
    }).join('');
    wrap.querySelectorAll('[data-prize]').forEach(btn => {
      btn.addEventListener('click', () => buyPrize(btn.dataset.prize));
    });
  }

  function buyPrize(id) {
    Audio.unlock();
    const p = Data.PRIZES.find(x => x.id === id);
    if (!p || save.prizes.includes(id) || save.medals < p.cost) return;
    save.medals -= p.cost;
    save.prizes.push(id);
    Audio.playAchievement();
    toast(`🎁 交換成功：${p.icon} ${p.name}（${p.buffText}）`, 'cyan');
    addLog(`🎁 獲得景品：${p.icon} ${p.name}`, 'good');
    checkAchievements();
    renderPrizes();
    persistSave();
  }

  function renderMissions() {
    const wrap = $('missionsList');
    wrap.innerHTML = save.missions.map((m, idx) => {
      const done = m.progress >= m.target;
      const pct = Math.min(100, (m.progress / m.target) * 100);
      return `
        <div class="mission-item">
          <div class="mission-top">
            <span class="mission-title">${m.title}</span>
            <span class="mission-reward">+${m.rewardBalls}珠 / +${m.rewardMedals}牌</span>
          </div>
          <div class="mission-bar"><div style="width:${pct}%"></div></div>
          <div class="mission-bottom">
            <span>進度 ${m.progress} / ${m.target}</span>
            ${done ? `<button class="buy-btn" data-claim="${idx}">領取獎勵</button>` : '<span>進行中</span>'}
          </div>
        </div>
      `;
    }).join('');
    wrap.querySelectorAll('[data-claim]').forEach(btn => {
      btn.addEventListener('click', () => claimMission(Number(btn.dataset.claim)));
    });

    $('achCount').textContent = `${save.achievements.length}/${Data.ACHIEVEMENTS.length}`;
    $('achievementsList').innerHTML = Data.ACHIEVEMENTS.map(a => {
      const ok = save.achievements.includes(a.id);
      return `
        <div class="ach-card ${ok ? 'unlocked' : ''}">
          <span class="ach-icon">${a.icon}</span>
          <div>
            <div class="ach-name">${a.name}</div>
            <div class="ach-desc">${a.desc}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderStats() {
    const s = save.stats;
    const rows = [
      ['總發射鋼珠', s.launched.toLocaleString()],
      ['累計贏得鋼珠', s.totalWonBalls.toLocaleString()],
      ['大當たり總數', s.totalBonuses],
      ['最高確變連莊', `${s.maxStreak} 連莊`],
      ['單次最高大獎', `${s.maxSingleJackpot} 珠`],
      ['最高連擊倍率', `x${s.maxCombo.toFixed(1)}`],
      ['撞擊保險桿', s.bumperHits],
      ['Start 入賞數', s.startHits],
      ['鬱金香命中', s.tulipHits],
      ['技能發動次數', s.skillsUsed]
    ];
    $('statsTable').innerHTML = rows.map(([k, v]) => `
      <div class="stats-cell"><span>${k}</span><strong>${v}</strong></div>
    `).join('');
  }

  function updateAutoButton() {
    $('btnAuto').classList.toggle('on', autoShoot);
    $('autoText').textContent = autoShoot ? '連發中…' : '自動連發';
  }

  // ----------------------------- 救濟補給輪盤 -----------------------------
  const wheelCanvas = $('wheelCanvas');
  const wCtx = wheelCanvas.getContext('2d');

  function drawWheel(angle) {
    const items = Data.WHEEL_PRIZES;
    const n = items.length;
    const arc = (Math.PI * 2) / n;
    const cx = 130, cy = 130, r = 122;
    wCtx.clearRect(0, 0, 260, 260);
    wCtx.save();
    wCtx.translate(cx, cy);
    wCtx.rotate(angle);
    for (let i = 0; i < n; i++) {
      wCtx.beginPath();
      wCtx.moveTo(0, 0);
      wCtx.arc(0, 0, r, i * arc, (i + 1) * arc);
      wCtx.closePath();
      wCtx.fillStyle = items[i].color;
      wCtx.fill();
      wCtx.strokeStyle = 'rgba(255,255,255,0.65)';
      wCtx.lineWidth = 2;
      wCtx.stroke();

      wCtx.save();
      wCtx.rotate(i * arc + arc * 0.5);
      wCtx.fillStyle = '#fff';
      wCtx.font = 'bold 14px sans-serif';
      wCtx.textAlign = 'right';
      wCtx.fillText(items[i].label, r - 14, 5);
      wCtx.restore();
    }
    wCtx.fillStyle = '#fff3c4';
    wCtx.beginPath();
    wCtx.arc(0, 0, 16, 0, Math.PI * 2);
    wCtx.fill();
    wCtx.restore();
  }

  function openWheelModal() {
    drawWheel(wheelAngle);
    $('wheelModal').hidden = false;
  }

  function spinWheel() {
    if (wheelSpinning) return;
    Audio.unlock();
    wheelSpinning = true;
    $('btnSpinWheel').disabled = true;
    const items = Data.WHEEL_PRIZES;
    const winIdx = Math.floor(Math.random() * items.length);
    const arc = (Math.PI * 2) / items.length;
    // 指標在正上方 (-PI/2)
    const targetMod = (-Math.PI * 0.5 - (winIdx + 0.5) * arc);
    const startAngle = wheelAngle;
    const totalRot = Math.PI * 2 * 6 + ((targetMod - startAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const startTime = performance.now();
    const dur = 2800;
    let lastSlice = -1;

    function anim(now) {
      const p = Math.min(1, (now - startTime) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      wheelAngle = startAngle + totalRot * ease;
      drawWheel(wheelAngle);

      const curSlice = Math.floor(((wheelAngle % (Math.PI * 2)) + Math.PI * 2) / arc) % items.length;
      if (curSlice !== lastSlice) {
        lastSlice = curSlice;
        Audio.playWheelTick();
      }
      if (p < 1) {
        requestAnimationFrame(anim);
      } else {
        wheelSpinning = false;
        $('btnSpinWheel').disabled = false;
        const prize = items[winIdx];
        save.balls += prize.balls;
        save.medals += prize.medals;
        Audio.playJackpot(prize.balls >= 350);
        toast(`🎡 恭喜獲得補給：+${prize.balls} 鋼珠${prize.medals ? ` / +${prize.medals} 獎牌` : ''}！`, 'cyan');
        addLog(`🎡 補給輪盤中獎：+${prize.balls} 鋼珠`, 'good');
        persistSave();
      }
    }
    requestAnimationFrame(anim);
  }

  // ----------------------------- 事件綁定 -----------------------------
  function bindEvents() {
    // 滑桿力道
    powerSlider.addEventListener('input', () => {
      power = Number(powerSlider.value);
      guidePts = Physics.predictLaunchArc(power);
      updatePowerLabel();
    });

    // 滑鼠滾輪微調力道 (於畫布上)
    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      power = Math.max(15, Math.min(100, power + (e.deltaY < 0 ? 2 : -2)));
      powerSlider.value = power;
      guidePts = Physics.predictLaunchArc(power);
      updatePowerLabel();
    }, { passive: false });

    // 發射按鈕 (支援點擊 & 長按 & 觸控)
    const launchBtn = $('btnLaunch');
    const startHold = e => {
      e.preventDefault();
      Audio.unlock();
      holdingLaunch = true;
      launchBtn.classList.add('pressing');
      if (launchCooldown <= 0) {
        if (launchBall()) launchCooldown = 0.22;
      }
    };
    const endHold = () => {
      holdingLaunch = false;
      launchBtn.classList.remove('pressing');
    };
    launchBtn.addEventListener('pointerdown', startHold);
    window.addEventListener('pointerup', endHold);
    launchBtn.addEventListener('pointercancel', endHold);

    // 點擊畫布也會解鎖音效並可發射一顆 (手機友善)
    canvas.addEventListener('pointerdown', () => {
      Audio.unlock();
    });

    // 自動連發與輕推
    $('btnAuto').addEventListener('click', () => {
      Audio.unlock();
      autoShoot = !autoShoot;
      updateAutoButton();
    });
    $('btnNudge').addEventListener('click', triggerNudge);

    // 右側頁籤
    document.querySelectorAll('.rtab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.rtab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.rtab-pane').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        $(`pane-${tab.dataset.tab}`).classList.add('active');
        if (tab.dataset.tab === 'upgrades') renderUpgrades();
        if (tab.dataset.tab === 'prizes') renderPrizes();
        if (tab.dataset.tab === 'missions') renderMissions();
        if (tab.dataset.tab === 'stats') renderStats();
      });
    });

    // 上方工具按鈕
    $('btnMute').addEventListener('click', () => {
      Audio.unlock();
      Audio.setMuted(!Audio.isMuted());
      $('muteIcon').textContent = Audio.isMuted() ? '🔇' : '🔊';
      $('btnMute').classList.toggle('off', Audio.isMuted());
    });
    $('btnBgm').addEventListener('click', () => {
      Audio.unlock();
      Audio.setBgmEnabled(!Audio.isBgmEnabled());
      $('bgmLabel').textContent = Audio.isBgmEnabled() ? 'BGM 開' : 'BGM 關';
      $('btnBgm').classList.toggle('off', !Audio.isBgmEnabled());
    });
    $('btnHelp').addEventListener('click', () => $('helpModal').hidden = false);
    $('btnSettings').addEventListener('click', () => $('settingsModal').hidden = false);
    $('btnOpenWheel').addEventListener('click', openWheelModal);
    $('btnSpinWheel').addEventListener('click', spinWheel);

    // 關閉 Modal
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => $(btn.dataset.close).hidden = true);
    });
    document.querySelectorAll('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', e => {
        if (e.target === bd) bd.hidden = true;
      });
    });

    // 設定控制
    $('sfxVolume').value = save.settings.sfxVolume;
    $('bgmVolume').value = save.settings.bgmVolume;
    $('optShowGuide').checked = save.settings.showGuide;
    $('optReduceFlash').checked = save.settings.reduceFlash;
    Audio.setSfxVolume(save.settings.sfxVolume / 100);
    Audio.setBgmVolume(save.settings.bgmVolume / 100);

    $('sfxVolume').addEventListener('input', e => {
      save.settings.sfxVolume = Number(e.target.value);
      Audio.setSfxVolume(save.settings.sfxVolume / 100);
      persistSave();
    });
    $('bgmVolume').addEventListener('input', e => {
      save.settings.bgmVolume = Number(e.target.value);
      Audio.setBgmVolume(save.settings.bgmVolume / 100);
      persistSave();
    });
    $('optShowGuide').addEventListener('change', e => {
      save.settings.showGuide = e.target.checked;
      persistSave();
    });
    $('optReduceFlash').addEventListener('change', e => {
      save.settings.reduceFlash = e.target.checked;
      persistSave();
    });

    $('btnExportSave').addEventListener('click', () => {
      try {
        const code = btoa(unescape(encodeURIComponent(JSON.stringify(save))));
        navigator.clipboard.writeText(code).then(() => toast('已複製存檔碼到剪貼簿！', 'cyan'))
          .catch(() => prompt('請手動複製存檔碼：', code));
      } catch {
        toast('匯出失敗', 'pink');
      }
    });
    $('btnImportSave').addEventListener('click', () => {
      const code = prompt('請貼上存檔碼：');
      if (!code) return;
      try {
        const parsed = JSON.parse(decodeURIComponent(escape(atob(code.trim()))));
        if (typeof parsed.balls !== 'number') throw new Error('bad');
        save = { ...defaultSave(), ...parsed };
        ensureMissions();
        persistSave();
        initMachineLayout(Data.MACHINES.find(m => m.id === save.currentMachine) || Data.MACHINES[0]);
        renderUpgrades();
        renderPrizes();
        renderMissions();
        renderStats();
        toast('存檔匯入成功！', 'cyan');
      } catch {
        toast('存檔碼格式錯誤！', 'pink');
      }
    });
    $('btnResetSave').addEventListener('click', () => {
      if (!confirm('確定要清除所有鋼珠、景品、強化與成就進度嗎？')) return;
      save = defaultSave();
      ensureMissions();
      persistSave();
      streak = 0;
      mode = 'normal';
      attackerOpen = false;
      slots.setRush(false);
      initMachineLayout(Data.MACHINES[0]);
      renderUpgrades();
      renderPrizes();
      renderMissions();
      renderStats();
      toast('進度已重置，重新開始吧！');
      $('settingsModal').hidden = true;
    });

    // 鍵盤操作
    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft') {
        power = Math.max(15, power - 2);
        powerSlider.value = power;
        guidePts = Physics.predictLaunchArc(power);
        updatePowerLabel();
      } else if (k === 'arrowright') {
        power = Math.min(100, power + 2);
        powerSlider.value = power;
        guidePts = Physics.predictLaunchArc(power);
        updatePowerLabel();
      } else if (k === 'z' || k === 'enter') {
        Audio.unlock();
        holdingLaunch = true;
      } else if (k === 'a') {
        Audio.unlock();
        autoShoot = !autoShoot;
        updateAutoButton();
      } else if (e.code === 'Space') {
        e.preventDefault();
        triggerNudge();
      } else if (k === '1') useSkill('twinGold');
      else if (k === '2') useSkill('magnet');
      else if (k === '3') useSkill('hotSpin');
      else if (k === '4') useSkill('burst');
      else if (k === 'm') $('btnMute').click();
      else if (k === 'b') $('btnBgm').click();
    });

    window.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'enter') holdingLaunch = false;
    });
  }

  // ----------------------------- 主迴圈啟動 -----------------------------
  function frame(now) {
    const dt = Math.min(0.035, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    renderBoard();
    requestAnimationFrame(frame);
  }

  function init() {
    initMachineLayout(machine);
    renderSkills();
    renderUpgrades();
    renderPrizes();
    renderMissions();
    renderStats();
    bindEvents();
    syncHud();
    addLog('歡迎來到霓虹柏青哥：極！祝你 777 大當たり！', 'jackpot');
    addLog('小提示：按住發射或按下 A 開啟自動連發。');
    requestAnimationFrame(frame);
  }

  init();
})();
