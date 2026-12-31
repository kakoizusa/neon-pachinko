/* =========================================================================
 * slots.js — 中央液晶老虎機狀態機 (保留玉、リーチ聽牌、昇格 777、復活演出)
 * ========================================================================= */
window.PachinkoSlots = (function () {
  function create(getMachine, getBonusOdds, onEvent) {
    let symbols = getMachine().symbols;
    let reels = [0, 1, 2];
    let reelOffsets = [0, 0, 0];
    let stopped = [true, true, true];
    let state = 'idle'; // idle | spinning | reach | revival | jackpot | miss
    let timer = 0;
    let phaseStep = 0;
    let reserve = 0;
    const MAX_RESERVE = 4;
    let hotReserve = false; // 技能「確變預兆」標記
    let outcome = null;
    let heartbeatTimer = 0;
    let bannerText = '';
    let flashColor = null;
    let isRushMode = false;

    function resetMachine() {
      symbols = getMachine().symbols;
      reels = [0, 1, 2];
      reelOffsets = [0, 0, 0];
      stopped = [true, true, true];
      state = 'idle';
      timer = 0;
      bannerText = '';
      flashColor = null;
    }

    function setRush(flag) {
      isRushMode = flag;
    }

    function queueSpin(isHot = false) {
      if (isHot) {
        hotReserve = true;
        if (reserve === 0 && state === 'idle') {
          startNextSpin();
        } else if (reserve < MAX_RESERVE) {
          reserve++;
        }
        return true;
      }
      if (reserve < MAX_RESERVE) {
        reserve++;
        return true;
      }
      return false;
    }

    function rollOutcome(machine, hot) {
      const bonus = getBonusOdds();
      const baseHit = isRushMode ? machine.odds.rushHit : machine.odds.normalHit;
      const hitChance = Math.min(0.85, baseHit + bonus.luckBonus + (hot ? 0.34 : 0));
      const willHit = Math.random() < hitChance;

      const symCount = machine.symbols.length;
      if (willHit) {
        const isSuper = Math.random() < (machine.odds.superRate + (hot ? 0.18 : 0));
        const symIdx = isSuper ? 0 : 1 + Math.floor(Math.random() * Math.min(2, symCount - 1));
        const isRevival = !hot && Math.random() < 0.16;
        return {
          type: isSuper ? 'super' : 'big',
          isReach: true,
          isRevival,
          final: [symIdx, symIdx, symIdx],
          decoyMid: (symIdx + 1) % symCount
        };
      }

      // 落空但有機會進入 リーチ (聽牌) 或 復活逆轉
      const willReach = hot || Math.random() < machine.odds.reachChance;
      if (willReach) {
        const symIdx = Math.floor(Math.random() * symCount);
        const willRevive = Math.random() < (machine.odds.revivalRate * 0.45 + bonus.luckBonus);
        if (willRevive) {
          return {
            type: symIdx === 0 ? 'super' : 'big',
            isReach: true,
            isRevival: true,
            final: [symIdx, symIdx, symIdx],
            decoyMid: (symIdx + 1) % symCount
          };
        }
        let mid = (symIdx + 1 + Math.floor(Math.random() * (symCount - 1))) % symCount;
        return {
          type: 'miss',
          isReach: true,
          isRevival: false,
          final: [symIdx, mid, symIdx],
          decoyMid: mid
        };
      }

      // 普通落空 (不同數字)
      const a = Math.floor(Math.random() * symCount);
      const c = (a + 1 + Math.floor(Math.random() * (symCount - 1))) % symCount;
      const b = Math.floor(Math.random() * symCount);
      return {
        type: 'miss',
        isReach: false,
        isRevival: false,
        final: [a, b, c],
        decoyMid: b
      };
    }

    function startNextSpin() {
      const machine = getMachine();
      symbols = machine.symbols;
      const hot = hotReserve;
      hotReserve = false;
      outcome = rollOutcome(machine, hot);
      state = 'spinning';
      stopped = [false, false, false];
      timer = 0;
      phaseStep = 0;
      heartbeatTimer = 0;
      bannerText = isRushMode ? '⚡ RUSH 高速回轉' : hot ? '🔥 確變預兆！' : '';
      flashColor = hot ? '#ff4d8d' : null;
      onEvent('spinStart', { hot, isRush: isRushMode });
    }

    function update(dt) {
      symbols = getMachine().symbols;
      const speedFast = isRushMode ? 22 : 16;

      if (state === 'idle') {
        if (reserve > 0) {
          reserve--;
          startNextSpin();
        }
        return;
      }

      timer += dt;

      // 更新轉動中捲軸
      for (let i = 0; i < 3; i++) {
        if (!stopped[i]) {
          const spd = (state === 'reach' && i === 1) ? 7.5 : speedFast;
          reelOffsets[i] += spd * dt;
          if (reelOffsets[i] >= 1) {
            reelOffsets[i] -= 1;
            reels[i] = (reels[i] + 1) % symbols.length;
            if (i === 1) onEvent('tick', { fast: isRushMode || state === 'reach' });
          }
        }
      }

      if (state === 'spinning') {
        const t1 = isRushMode ? 0.35 : 0.65;
        const t3 = isRushMode ? 0.62 : 1.15;
        const t2 = isRushMode ? 0.90 : 1.65;

        if (phaseStep === 0 && timer >= t1) {
          stopped[0] = true;
          reels[0] = outcome.final[0];
          reelOffsets[0] = 0;
          phaseStep = 1;
          onEvent('reelStop', { index: 0 });
        } else if (phaseStep === 1 && timer >= t3) {
          stopped[2] = true;
          reels[2] = outcome.final[2];
          reelOffsets[2] = 0;
          phaseStep = 2;
          onEvent('reelStop', { index: 2 });

          if (outcome.isReach) {
            state = 'reach';
            timer = 0;
            bannerText = 'リーチ!! 聽牌中!';
            flashColor = '#ffd166';
            onEvent('reach', { symbol: symbols[outcome.final[0]] });
          }
        } else if (phaseStep === 2 && !outcome.isReach && timer >= t2) {
          stopped[1] = true;
          reels[1] = outcome.final[1];
          reelOffsets[1] = 0;
          state = 'miss';
          timer = 0;
          bannerText = '';
          onEvent('reelStop', { index: 1 });
          onEvent('miss', {});
        }
      } else if (state === 'reach') {
        heartbeatTimer += dt;
        const hbInterval = timer > 1.0 ? 0.32 : 0.55;
        if (heartbeatTimer >= hbInterval) {
          heartbeatTimer = 0;
          onEvent('heartbeat', {});
        }
        const reachDuration = isRushMode ? 1.25 : 2.15;
        if (timer >= reachDuration) {
          stopped[1] = true;
          reelOffsets[1] = 0;
          onEvent('reelStop', { index: 1 });

          if (outcome.isRevival) {
            reels[1] = outcome.decoyMid;
            state = 'revival';
            timer = 0;
            bannerText = '……咦？';
            flashColor = '#666';
          } else if (outcome.type === 'big' || outcome.type === 'super') {
            reels[1] = outcome.final[1];
            triggerJackpot();
          } else {
            reels[1] = outcome.final[1];
            state = 'miss';
            timer = 0;
            bannerText = '惜敗…';
            flashColor = null;
            onEvent('miss', {});
          }
        }
      } else if (state === 'revival') {
        if (timer >= 0.85) {
          reels[1] = outcome.final[1];
          bannerText = '復活逆轉!!';
          triggerJackpot(true);
        }
      } else if (state === 'jackpot') {
        if (timer >= 2.6) {
          state = 'idle';
          timer = 0;
          flashColor = null;
          bannerText = isRushMode ? '⚡ RUSH 持續中' : '';
        }
      } else if (state === 'miss') {
        if (timer >= 0.42) {
          state = 'idle';
          timer = 0;
          bannerText = '';
        }
      }
    }

    function triggerJackpot(revived = false) {
      state = 'jackpot';
      timer = 0;
      const isSuper = outcome.type === 'super';
      bannerText = isSuper ? '★ SUPER 777 ★' : (revived ? '復活大當たり!!' : 'BIG BONUS!!');
      flashColor = isSuper ? '#2de2e6' : '#ffd166';
      onEvent('jackpot', {
        isSuper,
        revived,
        symbol: symbols[outcome.final[0]]
      });
    }

    function getRenderState() {
      return {
        symbols,
        reels,
        reelOffsets,
        stopped,
        state,
        reserve,
        maxReserve: MAX_RESERVE,
        hotReserve,
        bannerText,
        flashColor,
        timer
      };
    }

    return {
      resetMachine,
      setRush,
      queueSpin,
      update,
      getRenderState
    };
  }

  return { create };
})();
