/* =========================================================================
 * data.js — 機台設定、盤面機關座標、技能、強化、景品、成就與任務資料表
 * ========================================================================= */
window.PachinkoData = (function () {
  const BOARD = {
    W: 540,
    H: 800,
    CX: 286,            // 遊玩區中心 (扣除左側發射軌道後的對稱中心)
    ARC_CX: 270,        // 外圈圓弧圓心
    ARC_CY: 260,
    R_OUTER: 256,       // 外牆半徑 (左=14, 上=4, 右=526)
    R_INNER: 224,       // 發射軌道內牆半徑 (左=46)
    INNER_END_ANGLE: Math.PI * 1.29, // 軌道出口角度
    LAUNCH_X: 30,
    LAUNCH_Y: 718,
    BALL_R: 9.5,
    GRAVITY: 760,
    LCD: { x: 186, y: 222, w: 200, h: 138, r: 16 },
    START_CHUCKER: { x: 286, y: 486, w: 56, h: 16 },
    ATTACKER: { x: 286, y: 616, w: 118, h: 18 },
    RIGHT_GATE: { x: 488, y: 392, w: 46, h: 14 },
    DRAIN_Y: 785
  };

  // 建立對稱釘陣工具 (確保間距 >= 34px，絕不卡珠)
  function mirrorPin(dx, y, type = 'brass', r = 4.2) {
    if (dx === 0) return [{ x: BOARD.CX, y, r, type }];
    return [
      { x: BOARD.CX - dx, y, r, type },
      { x: BOARD.CX + dx, y, r, type }
    ];
  }

  function makeArcPins(count, cy, rx, ry, startDeg, endDeg, type = 'brass') {
    const out = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const a = (startDeg + (endDeg - startDeg) * t) * Math.PI / 180;
      out.push({ x: BOARD.CX + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, r: 4.0, type });
    }
    return out;
  }

  // 三大機台共用安全的盤面框架，並各自擁有獨特釘陣、機關與老虎機風格
  const MACHINES = [
    {
      id: 'sakura',
      name: '櫻花招財貓',
      icon: '🌸',
      tabC1: '#ffd166',
      tabC2: '#ff8fab',
      tabGlow: 'rgba(255, 143, 171, 0.55)',
      marquee: '🌸 櫻花招財貓 • 大獎機率 1/9 • 確變 68% • 平衡高連莊推薦',
      theme: {
        bgTop: '#33122b',
        bgMid: '#1f0d26',
        bgBot: '#12081c',
        accent: '#ff6fa3',
        accent2: '#ffd166',
        pinFill: '#f4c76b',
        pinGlow: '#ff9ec2',
        railColor: '#ffb3c6',
        pattern: 'sakura',
        lcdBg: '#200b26'
      },
      // 數學參數 (為了網頁遊戲爽感，調高為高節奏爽快版!)
      odds: {
        normalHit: 0.115,      // 一般入賞開獎機率 (~1/8.7)
        rushHit: 0.44,         // 確變 RUSH 開獎機率
        reachChance: 0.34,     // 聽牌演出機率
        kakuhenRate: 0.68,     // 大獎後進入確變機率
        superRate: 0.28,       // 升級為 777 SUPER FEVER 機率
        revivalRate: 0.22      // 落空後復活逆轉機率
      },
      symbols: [
        { id: '7', char: '7', color: '#ff4d6d', weight: 1, name: '幸運7' },
        { id: 'cat', char: '🐱', color: '#ffd166', weight: 2, name: '招財貓' },
        { id: 'sakura', char: '🌸', color: '#ff99c8', weight: 3, name: '櫻花' },
        { id: 'daruma', char: '達', color: '#ff7b00', weight: 3, name: '達摩' },
        { id: 'fan', char: '扇', color: '#2de2e6', weight: 3, name: '金扇' },
        { id: 'bell', char: '鈴', color: '#a8ff78', weight: 3, name: '開運鈴' }
      ],
      payout: {
        tulip: 8,
        start: 3,
        attacker: 14,
        rightGate: 5,
        bigBonusBalls: 60,
        superBonusBalls: 110,
        medalBonus: 25
      },
      pins: [
        // 頂部導流弧釘
        ...makeArcPins(7, 130, 152, 26, 200, 340, 'brass'),
        // 中上左右斜陣 (避開 LCD 186..386, y 222..360)
        ...mirrorPin(132, 168),
        ...mirrorPin(168, 202),
        ...mirrorPin(118, 212, 'gold'),
        ...mirrorPin(142, 256),
        ...mirrorPin(178, 286),
        ...mirrorPin(126, 314),
        ...mirrorPin(164, 348, 'gold'),
        // LCD 下方漏斗導向 Start Chucker (286, 486)
        ...mirrorPin(36, 404),
        ...mirrorPin(84, 408, 'gold'),
        ...mirrorPin(136, 422),
        ...mirrorPin(56, 452, 'brass'),
        ...mirrorPin(112, 466),
        // 下層鬱金香與大入賞口間緩衝釘
        ...mirrorPin(158, 496),
        ...mirrorPin(92, 540, 'gold'),
        ...mirrorPin(42, 558),
        ...mirrorPin(196, 560),
        ...mirrorPin(126, 622),
        ...mirrorPin(168, 672),
        ...mirrorPin(82, 686)
      ],
      windmills: [
        { x: 116, y: 374, r: 22, speed: 1.5, color: '#ff8fab' },
        { x: 456, y: 374, r: 22, speed: -1.5, color: '#ffd166' }
      ],
      bumpers: [
        { x: 186, y: 158, r: 17, points: 3, color: '#ff4d8d' },
        { x: 386, y: 158, r: 17, points: 3, color: '#ff4d8d' },
        { x: 286, y: 142, r: 18, points: 5, color: '#ffd166' }
      ],
      tulips: [
        { id: 'left', x: 122, y: 518, w: 38, openW: 66, payout: 9, color: '#ff6fa3' },
        { id: 'right', x: 450, y: 518, w: 38, openW: 66, payout: 9, color: '#ffd166' }
      ],
      movingGate: {
        active: true,
        baseX: 286,
        y: 446,
        w: 44,
        h: 10,
        amp: 68,
        speed: 1.25
      }
    },
    {
      id: 'dragon',
      name: '賽博霓虹龍',
      icon: '⚡',
      tabC1: '#2de2e6',
      tabC2: '#a855f7',
      tabGlow: 'rgba(45, 226, 230, 0.55)',
      marquee: '⚡ 賽博霓虹龍 • 高波動爆發機 • 確變 76% • 超高獎牌倍率！',
      theme: {
        bgTop: '#0c233a',
        bgMid: '#120f31',
        bgBot: '#090718',
        accent: '#2de2e6',
        accent2: '#c77dff',
        pinFill: '#7df9ff',
        pinGlow: '#2de2e6',
        railColor: '#72efdd',
        pattern: 'cyber',
        lcdBg: '#091229'
      },
      odds: {
        normalHit: 0.095,
        rushHit: 0.50,
        reachChance: 0.38,
        kakuhenRate: 0.76,
        superRate: 0.38,
        revivalRate: 0.28
      },
      symbols: [
        { id: '7', char: '7', color: '#2de2e6', weight: 1, name: '量子7' },
        { id: 'dragon', char: '🐉', color: '#ffd166', weight: 2, name: '霓虹龍' },
        { id: 'bolt', char: '⚡', color: '#fff176', weight: 3, name: '雷鳴' },
        { id: 'star', char: '★', color: '#c77dff', weight: 3, name: '極星' },
        { id: 'gem', char: '◆', color: '#42f59e', weight: 3, name: '晶片' },
        { id: 'wave', char: 'Ψ', color: '#ff4d8d', weight: 3, name: '脈衝' }
      ],
      payout: {
        tulip: 10,
        start: 4,
        attacker: 18,
        rightGate: 7,
        bigBonusBalls: 80,
        superBonusBalls: 150,
        medalBonus: 38
      },
      pins: [
        ...makeArcPins(5, 118, 128, 22, 200, 340, 'gold'),
        ...mirrorPin(158, 174),
        ...mirrorPin(122, 212),
        ...mirrorPin(164, 246, 'gold'),
        ...mirrorPin(132, 294),
        ...mirrorPin(172, 336),
        ...mirrorPin(118, 378, 'gold'),
        // 中央高速菱形釘陣
        ...mirrorPin(48, 396),
        ...mirrorPin(92, 424),
        ...mirrorPin(148, 434),
        ...mirrorPin(62, 464, 'gold'),
        ...mirrorPin(108, 496),
        ...mirrorPin(168, 514),
        ...mirrorPin(86, 558),
        ...mirrorPin(44, 574),
        ...mirrorPin(194, 580),
        ...mirrorPin(132, 646, 'gold'),
        ...mirrorPin(84, 692)
      ],
      windmills: [
        { x: 140, y: 258, r: 20, speed: 2.4, color: '#2de2e6' },
        { x: 432, y: 258, r: 20, speed: -2.4, color: '#c77dff' }
      ],
      bumpers: [
        { x: 206, y: 162, r: 19, points: 5, color: '#2de2e6' },
        { x: 366, y: 162, r: 19, points: 5, color: '#c77dff' },
        { x: 286, y: 138, r: 20, points: 8, color: '#ffd166' },
        { x: 108, y: 344, r: 15, points: 4, color: '#ff4d8d' },
        { x: 464, y: 344, r: 15, points: 4, color: '#ff4d8d' }
      ],
      tulips: [
        { id: 'left', x: 120, y: 526, w: 36, openW: 68, payout: 11, color: '#2de2e6' },
        { id: 'right', x: 452, y: 526, w: 36, openW: 68, payout: 11, color: '#c77dff' }
      ],
      movingGate: {
        active: true,
        baseX: 286,
        y: 444,
        w: 50,
        h: 10,
        amp: 78,
        speed: 1.95
      }
    },
    {
      id: 'abyss',
      name: '深海神殿',
      icon: '🌊',
      tabC1: '#42f59e',
      tabC2: '#2de2e6',
      tabGlow: 'rgba(66, 245, 158, 0.5)',
      marquee: '🌊 深海神殿 • 雙風車連鎖機 • 超容易入賞 • 連擊爽度滿點！',
      theme: {
        bgTop: '#062f33',
        bgMid: '#071d2c',
        bgBot: '#050f1d',
        accent: '#42f59e',
        accent2: '#ffd166',
        pinFill: '#80ffdb',
        pinGlow: '#42f59e',
        railColor: '#64dfdf',
        pattern: 'wave',
        lcdBg: '#041a24'
      },
      odds: {
        normalHit: 0.135,
        rushHit: 0.42,
        reachChance: 0.30,
        kakuhenRate: 0.64,
        superRate: 0.26,
        revivalRate: 0.32
      },
      symbols: [
        { id: '7', char: '7', color: '#42f59e', weight: 1, name: '海皇7' },
        { id: 'pearl', char: '珍珠', color: '#f8f9fa', weight: 2, name: '明珠' },
        { id: 'shell', char: '🐚', color: '#ffd166', weight: 3, name: '黃金貝' },
        { id: 'trident', char: 'Ψ', color: '#2de2e6', weight: 3, name: '三叉戟' },
        { id: 'moon', char: '月', color: '#9bf6ff', weight: 3, name: '潮汐月' },
        { id: 'coral', char: '珊', color: '#ff8fab', weight: 3, name: '珊瑚' }
      ],
      payout: {
        tulip: 10,
        start: 4,
        attacker: 15,
        rightGate: 6,
        bigBonusBalls: 68,
        superBonusBalls: 120,
        medalBonus: 28
      },
      pins: [
        ...makeArcPins(7, 134, 158, 22, 200, 340, 'brass'),
        ...mirrorPin(138, 178),
        ...mirrorPin(172, 214, 'gold'),
        ...mirrorPin(126, 248),
        ...mirrorPin(162, 294),
        ...mirrorPin(122, 338),
        ...mirrorPin(38, 398, 'gold'),
        ...mirrorPin(88, 398),
        ...mirrorPin(142, 408),
        ...mirrorPin(60, 444),
        ...mirrorPin(116, 458),
        ...mirrorPin(158, 492, 'gold'),
        ...mirrorPin(94, 536),
        ...mirrorPin(40, 554),
        ...mirrorPin(190, 562),
        ...mirrorPin(124, 628),
        ...mirrorPin(172, 676),
        ...mirrorPin(88, 690)
      ],
      windmills: [
        { x: 118, y: 392, r: 24, speed: 1.8, color: '#42f59e' },
        { x: 454, y: 392, r: 24, speed: -1.8, color: '#2de2e6' },
        { x: 286, y: 150, r: 22, speed: 2.0, color: '#ffd166' }
      ],
      bumpers: [
        { x: 184, y: 162, r: 17, points: 4, color: '#42f59e' },
        { x: 388, y: 162, r: 17, points: 4, color: '#2de2e6' },
        { x: 146, y: 586, r: 15, points: 4, color: '#ffd166' },
        { x: 426, y: 586, r: 15, points: 4, color: '#ffd166' }
      ],
      tulips: [
        { id: 'left', x: 118, y: 514, w: 42, openW: 72, payout: 11, color: '#42f59e' },
        { id: 'right', x: 454, y: 514, w: 42, openW: 72, payout: 11, color: '#2de2e6' }
      ],
      movingGate: {
        active: true,
        baseX: 286,
        y: 448,
        w: 40,
        h: 10,
        amp: 62,
        speed: 0.95
      }
    }
  ];

  // 主動技能 (1-4 快捷鍵)
  const SKILLS = [
    {
      id: 'twinGold',
      key: '1',
      name: '黃金雙連彈',
      icon: '🪙',
      cost: 20,
      desc: '立即連射2顆2倍黃金珠'
    },
    {
      id: 'magnet',
      key: '2',
      name: '磁力引導',
      icon: '🧲',
      cost: 30,
      desc: '6秒內吸引鋼珠往入賞口'
    },
    {
      id: 'hotSpin',
      key: '3',
      name: '確變預兆',
      icon: '🔥',
      cost: 35,
      desc: '下次轉輪必聽牌並提升大獎率'
    },
    {
      id: 'burst',
      key: '4',
      name: '狂熱連發',
      icon: '💫',
      cost: 45,
      desc: '5秒內免費最佳力道瘋狂連射'
    }
  ];

  // 永久強化項目
  const UPGRADES = [
    {
      id: 'tulipValue',
      name: '鬱金香鍍金',
      icon: '🌷',
      maxLv: 8,
      baseCost: 80,
      costScale: 1.55,
      currency: 'balls',
      desc: '每級鬱金香與入賞口收益 +2'
    },
    {
      id: 'goldChance',
      name: '黃金珠精煉',
      icon: '✨',
      maxLv: 6,
      baseCost: 12,
      costScale: 1.65,
      currency: 'medals',
      desc: '提升黃金、虹珠、電擊珠出現率'
    },
    {
      id: 'energyGain',
      name: '電容增壓器',
      icon: '🔋',
      maxLv: 6,
      baseCost: 100,
      costScale: 1.5,
      currency: 'balls',
      desc: '每級技能能量獲取速度 +18%'
    },
    {
      id: 'luckCharm',
      name: '開運御守',
      icon: '🧿',
      maxLv: 6,
      baseCost: 18,
      costScale: 1.75,
      currency: 'medals',
      desc: '每級略微提升大當たり與復活率'
    },
    {
      id: 'bonusRounds',
      name: '大入賞擴充',
      icon: '🎰',
      maxLv: 5,
      baseCost: 22,
      costScale: 1.8,
      currency: 'medals',
      desc: '每級增加大獎回饋時間與獎勵珠'
    },
    {
      id: 'sweetAssist',
      name: '彈簧校準器',
      icon: '🎯',
      maxLv: 5,
      baseCost: 90,
      costScale: 1.55,
      currency: 'balls',
      desc: '縮小發射偏移，提高落點精準度'
    }
  ];

  // 柏青哥招牌景品交換所 (永久被動加成)
  const PRIZES = [
    { id: 'ramen', icon: '🍜', name: '深夜拉麵券', cost: 15, buffText: '入賞鋼珠 +5%', buff: { payoutMult: 0.05 } },
    { id: 'snack', icon: '🍡', name: '彩虹糰子盒', cost: 22, buffText: '能量獲取 +10%', buff: { energyMult: 0.10 } },
    { id: 'maneki', icon: '🐱', name: '純金招財貓', cost: 35, buffText: '特殊珠率 +5%', buff: { specialChance: 0.05 } },
    { id: 'retro', icon: '🎮', name: '復古掌機', cost: 48, buffText: '連擊上限 +1.0x', buff: { maxCombo: 1.0 } },
    { id: 'goldbar', icon: '🧈', name: '紀念金條', cost: 70, buffText: '獎牌獲得 +20%', buff: { medalMult: 0.20 } },
    { id: 'daruma', icon: '🏮', name: '霓虹大達摩', cost: 95, buffText: '大獎機率 +1.5%', buff: { luckBonus: 0.015 } },
    { id: 'crown', icon: '👑', name: '柏青哥皇冠', cost: 130, buffText: '入賞鋼珠 +15%', buff: { payoutMult: 0.15 } },
    { id: 'trophy', icon: '🏆', name: '傳說極神杯', cost: 200, buffText: '全報酬 +25%', buff: { payoutMult: 0.15, medalMult: 0.25 } }
  ];

  // 任務模板池
  const MISSION_POOL = [
    { id: 'launch', title: '發射 {n} 顆鋼珠', targets: [40, 80, 150], rewardBalls: 60, rewardMedals: 8 },
    { id: 'bumper', title: '撞擊保險桿 {n} 次', targets: [15, 35, 65], rewardBalls: 70, rewardMedals: 10 },
    { id: 'start', title: '進入 Start 口 {n} 次', targets: [6, 12, 22], rewardBalls: 85, rewardMedals: 12 },
    { id: 'tulip', title: '擊中鬱金香 {n} 次', targets: [5, 10, 18], rewardBalls: 75, rewardMedals: 10 },
    { id: 'spin', title: '轉動老虎機 {n} 次', targets: [6, 12, 20], rewardBalls: 80, rewardMedals: 12 },
    { id: 'skill', title: '使用主動技能 {n} 次', targets: [2, 4, 7], rewardBalls: 65, rewardMedals: 14 },
    { id: 'bonus', title: '達成大當たり {n} 次', targets: [1, 2, 3], rewardBalls: 120, rewardMedals: 24 }
  ];

  // 成就徽章 (12 個)
  const ACHIEVEMENTS = [
    { id: 'firstLaunch', icon: '🚀', name: '初試啼聲', desc: '發射第 1 顆鋼珠' },
    { id: 'launch500', icon: '💫', name: '鋼珠達人', desc: '累計發射 500 顆鋼珠' },
    { id: 'firstBonus', icon: '🎉', name: '初大當たり', desc: '首次達成大當たり' },
    { id: 'streak3', icon: '🔥', name: '三連莊！', desc: '達成確變 3 連莊' },
    { id: 'streak7', icon: '👑', name: '霓虹霸主', desc: '達成確變 7 連莊' },
    { id: 'super777', icon: '7️⃣', name: '神降臨 777', desc: '觸發超・霓虹爆發' },
    { id: 'combo5', icon: '⚡', name: '極速連鎖', desc: '達成 5.0x 連擊倍率' },
    { id: 'rich1000', icon: '💰', name: '滿缽滿盆', desc: '持有鋼珠達 1,000 顆' },
    { id: 'rich3000', icon: '🏦', name: '柏青哥大亨', desc: '持有鋼珠達 3,000 顆' },
    { id: 'prize3', icon: '🎁', name: '景品收藏家', desc: '收集 3 件景品' },
    { id: 'prizeAll', icon: '🏆', name: '景品全制霸', desc: '收集全部 8 件景品' },
    { id: 'allMachines', icon: '🕹️', name: '三台制霸', desc: '體驗全部 3 種機台' }
  ];

  // 救濟轉盤獎勵
  const WHEEL_PRIZES = [
    { label: '120 珠', balls: 120, medals: 0, color: '#3b82f6' },
    { label: '200 珠', balls: 200, medals: 5, color: '#ff4d8d' },
    { label: '150 珠', balls: 150, medals: 0, color: '#10b981' },
    { label: '350 珠!', balls: 350, medals: 12, color: '#f59e0b' },
    { label: '180 珠', balls: 180, medals: 4, color: '#8b5cf6' },
    { label: '500 大獎!', balls: 500, medals: 25, color: '#ec4899' }
  ];

  return {
    BOARD,
    MACHINES,
    SKILLS,
    UPGRADES,
    PRIZES,
    MISSION_POOL,
    ACHIEVEMENTS,
    WHEEL_PRIZES
  };
})();
