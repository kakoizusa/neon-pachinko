/* =========================================================================
 * physics.js — 高穩定度柏青哥 2D 物理引擎 (軌道參數化 + 子步長碰撞檢測)
 * ========================================================================= */
window.PachinkoPhysics = (function () {
  const { BOARD } = window.PachinkoData;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  // 將發射力道 (15..100) 換算為軌道初速
  // 15..35%: 偏弱安全退回發射座
  // 44..58%: 中央 Sweet Spot (精準落入 x=230..350 中央/風車/Start口)
  // 75..95%: 右打ち獎勵通道 (精準進入 x=480..512 右側軌道)
  function powerToSpeed(power) {
    const t = clamp((power - 15) / 85, 0, 1);
    return 950 + t * 235; // 950..1185 px/s
  }

  // 圓與線段最近點碰撞
  function collideCircleSegment(ball, x1, y1, x2, y2, restitution = 0.55) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return false;
    const t = clamp(((ball.x - x1) * dx + (ball.y - y1) * dy) / lenSq, 0, 1);
    const px = x1 + t * dx;
    const py = y1 + t * dy;
    const nxRaw = ball.x - px;
    const nyRaw = ball.y - py;
    const distSq = nxRaw * nxRaw + nyRaw * nyRaw;
    const minD = ball.r;
    if (distSq >= minD * minD || distSq < 1e-8) return false;
    const dist = Math.sqrt(distSq);
    const nx = nxRaw / dist;
    const ny = nyRaw / dist;
    const overlap = minD - dist;
    ball.x += nx * overlap;
    ball.y += ny * overlap;

    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + restitution) * vn * nx;
      ball.vy -= (1 + restitution) * vn * ny;
      // 微量切線摩擦
      const tx = -ny;
      const ty = nx;
      const vt = ball.vx * tx + ball.vy * ty;
      ball.vx -= vt * 0.04 * tx;
      ball.vy -= vt * 0.04 * ty;
      return Math.abs(vn);
    }
    return 0;
  }

  // 圓與圓角矩形碰撞 (用於中央 LCD 外框)
  function collideCircleRoundedRect(ball, rx, ry, rw, rh, cornerR, restitution = 0.5) {
    const innerX = clamp(ball.x, rx + cornerR, rx + rw - cornerR);
    const innerY = clamp(ball.y, ry + cornerR, ry + rh - cornerR);
    const dx = ball.x - innerX;
    const dy = ball.y - innerY;
    const distSq = dx * dx + dy * dy;
    const minD = ball.r + cornerR;
    if (distSq >= minD * minD || distSq < 1e-8) return 0;
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = minD - dist;
    ball.x += nx * overlap;
    ball.y += ny * overlap;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= (1 + restitution) * vn * nx;
      ball.vy -= (1 + restitution) * vn * ny;
      // 若恰好停在平坦頂端，給一點點滑開角度
      if (Math.abs(nx) < 0.08 && ny < -0.9 && Math.abs(ball.vx) < 28) {
        ball.vx += (ball.x < rx + rw * 0.5 ? -1 : 1) * 55;
      }
      return Math.abs(vn);
    }
    return 0;
  }

  // 計算導引軌跡預覽點 (純視覺輔助)
  function predictLaunchArc(power) {
    const R_LANE = (BOARD.R_OUTER + BOARD.R_INNER) * 0.5;
    let mode = 'straight';
    let y = BOARD.LAUNCH_Y;
    let theta = Math.PI;
    let v = powerToSpeed(power);
    let x = BOARD.LAUNCH_X;
    let vx = 0;
    let vy = -v;
    const dt = 0.008;
    const pts = [];

    for (let i = 0; i < 320; i++) {
      if (mode === 'straight') {
        vy += BOARD.GRAVITY * dt;
        vy *= (1 - 0.03 * dt);
        y += vy * dt;
        if (vy >= 0) break;
        if (y <= BOARD.ARC_CY) {
          mode = 'arc';
          theta = Math.PI;
          v = -vy;
        }
        x = BOARD.LAUNCH_X;
      } else if (mode === 'arc') {
        const at = BOARD.GRAVITY * Math.cos(theta);
        v += at * dt;
        v *= (1 - 0.045 * dt);
        theta += (v / R_LANE) * dt;
        x = BOARD.ARC_CX + Math.cos(theta) * R_LANE;
        y = BOARD.ARC_CY + Math.sin(theta) * R_LANE;
        if (theta < Math.PI) break;
        if (theta > BOARD.INNER_END_ANGLE + 0.04) {
          const normalForce = (v * v) / R_LANE + BOARD.GRAVITY * Math.sin(theta);
          if (normalForce <= 16 || theta >= Math.PI * 1.94) {
            mode = 'free';
            vx = -Math.sin(theta) * v;
            vy = Math.cos(theta) * v + 20;
          }
        }
      } else {
        vy += BOARD.GRAVITY * dt;
        vx *= (1 - 0.09 * dt);
        vy *= (1 - 0.05 * dt);
        x += vx * dt;
        y += vy * dt;
        if (x + BOARD.BALL_R > BOARD.ARC_CX + BOARD.R_OUTER) {
          x = BOARD.ARC_CX + BOARD.R_OUTER - BOARD.BALL_R;
          vx = -vx * 0.56;
        }
        if (y > 245) break;
      }
      if (i % 4 === 0 && mode !== 'straight') {
        pts.push({ x, y });
      }
    }
    return pts;
  }

  // 主物理步進
  function step(state, dt, callbacks) {
    const { balls, machine, windmills, tulips, movingGate, attackerOpen, magnetTime } = state;
    const SUBSTEPS = 4;
    const h = dt / SUBSTEPS;
    const R_LANE = (BOARD.R_OUTER + BOARD.R_INNER) * 0.5;
    const OUTER_X_RIGHT = BOARD.ARC_CX + BOARD.R_OUTER;
    const INNER_WALL_X = BOARD.ARC_CX - BOARD.R_INNER;

    // 旋轉風車
    for (const wm of windmills) {
      wm.angle += wm.speed * dt;
    }

    // 鬱金香開閉計時
    for (const tl of tulips) {
      if (tl.openTimer > 0) {
        tl.openTimer = Math.max(0, tl.openTimer - dt);
        if (tl.openTimer === 0) tl.open = false;
      }
      const target = tl.open ? 1 : 0;
      tl.openAnim += (target - tl.openAnim) * Math.min(1, dt * 10);
      if (tl.cooldown > 0) tl.cooldown = Math.max(0, tl.cooldown - dt);
    }

    // 移動擋板
    if (movingGate) {
      movingGate.phase += movingGate.speed * dt;
      movingGate.x = movingGate.baseX + Math.sin(movingGate.phase) * movingGate.amp;
    }

    for (let s = 0; s < SUBSTEPS; s++) {
      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        if (b.dead) continue;

        b.age += h;
        b.hitCooldown = Math.max(0, b.hitCooldown - h);

        // ---- 軌道內發射物理 ----
        if (b.rail === 'straight') {
          b.vy += BOARD.GRAVITY * h;
          b.vy *= (1 - 0.03 * h);
          b.y += b.vy * h;
          b.x = BOARD.LAUNCH_X;
          if (b.y <= BOARD.ARC_CY && b.vy < 0) {
            b.rail = 'arc';
            b.theta = Math.PI;
            b.railSpeed = -b.vy;
          } else if (b.y >= BOARD.LAUNCH_Y + 2 && b.vy > 0) {
            // 力道過小滾回發射座，安全退還鋼珠
            b.dead = true;
            callbacks.onRefundBall(b);
          }
          continue;
        }

        if (b.rail === 'arc') {
          const at = BOARD.GRAVITY * Math.cos(b.theta);
          b.railSpeed += at * h;
          b.railSpeed *= (1 - 0.045 * h);
          b.theta += (b.railSpeed / R_LANE) * h;

          // 力道不足回滑至左側垂直軌道
          if (b.theta < Math.PI) {
            b.rail = 'straight';
            b.x = BOARD.LAUNCH_X;
            b.y = BOARD.ARC_CY;
            b.vy = Math.abs(b.railSpeed);
            continue;
          }

          b.x = BOARD.ARC_CX + Math.cos(b.theta) * R_LANE;
          b.y = BOARD.ARC_CY + Math.sin(b.theta) * R_LANE;

          // 超過內軌出口後，離心力不足即自然脫離軌道落下
          if (b.theta > BOARD.INNER_END_ANGLE + 0.04) {
            const normalForce = (b.railSpeed * b.railSpeed) / R_LANE + BOARD.GRAVITY * Math.sin(b.theta);
            if (normalForce <= 16 || b.theta >= Math.PI * 1.94) {
              b.rail = null;
              b.vx = -Math.sin(b.theta) * b.railSpeed;
              b.vy = Math.cos(b.theta) * b.railSpeed;
              // 略微加入極小隨機擾動，增加真實柏青哥豐富變化
              b.vx += (Math.random() - 0.5) * state.launchJitter;
              b.vy += 20;
            }
          }
          continue;
        }

        // ---- 自由落體盤面物理 ----
        b.vy += BOARD.GRAVITY * h;

        // 磁力技能：溫和吸引鋼珠朝向 Start 口 / 開啟中的大入賞口
        if (magnetTime > 0) {
          const targetX = attackerOpen ? BOARD.ATTACKER.x : BOARD.START_CHUCKER.x;
          const targetY = attackerOpen ? BOARD.ATTACKER.y : BOARD.START_CHUCKER.y;
          const mdx = targetX - b.x;
          const mdy = targetY - b.y;
          const dist = Math.hypot(mdx, mdy);
          if (dist > 14 && dist < 210 && b.y > 320 && b.y < 640) {
            const pull = (1 - dist / 210) * 520;
            b.vx += (mdx / dist) * pull * h;
            b.vy += (mdy / dist) * pull * h;
          }
        }

        // 輕微空氣阻力與限速
        b.vx *= (1 - 0.09 * h);
        b.vy *= (1 - 0.05 * h);
        const speed = Math.hypot(b.vx, b.vy);
        if (speed > 980) {
          const k = 980 / speed;
          b.vx *= k;
          b.vy *= k;
        }

        b.x += b.vx * h;
        b.y += b.vy * h;

        // 記錄拖尾 (僅外層最後一子步)
        if (s === SUBSTEPS - 1 && b.trail) {
          b.trail.push({ x: b.x, y: b.y });
          if (b.trail.length > 9) b.trail.shift();
        }

        // 1. 外圓弧頂部牆壁
        const odx = b.x - BOARD.ARC_CX;
        const ody = b.y - BOARD.ARC_CY;
        if (ody < 0) {
          const dist = Math.hypot(odx, ody);
          const maxDist = BOARD.R_OUTER - b.r;
          if (dist > maxDist && dist > 1e-4) {
            const nx = odx / dist;
            const ny = ody / dist;
            b.x = BOARD.ARC_CX + nx * maxDist;
            b.y = BOARD.ARC_CY + ny * maxDist;
            const vn = b.vx * nx + b.vy * ny;
            if (vn > 0) {
              b.vx -= 1.48 * vn * nx;
              b.vy -= 1.48 * vn * ny;
            }
          }
        }

        // 2. 右外牆與左內牆 (防止鋼珠回流發射軌道)
        if (b.x + b.r > OUTER_X_RIGHT) {
          b.x = OUTER_X_RIGHT - b.r;
          if (b.vx > 0) b.vx = -b.vx * 0.56;
        }
        if (b.y >= BOARD.ARC_CY && b.x - b.r < INNER_WALL_X) {
          b.x = INNER_WALL_X + b.r;
          if (b.vx < 0) b.vx = -b.vx * 0.56;
        }

        // 逆流防止弧線 (左上方內牆延伸，擋住遊玩區鋼珠掉回軌道)
        if (b.y < BOARD.ARC_CY && b.x < 185) {
          const dist = Math.hypot(odx, ody);
          const angle = Math.atan2(ody, odx) + (ody < 0 ? 0 : 0);
          const normAngle = angle < 0 ? angle + Math.PI * 2 : angle;
          if (normAngle >= Math.PI && normAngle <= BOARD.INNER_END_ANGLE + 0.02) {
            const minR = BOARD.R_INNER + b.r;
            if (dist < minR && dist > 1e-4) {
              const nx = odx / dist;
              const ny = ody / dist;
              b.x = BOARD.ARC_CX + nx * minR;
              b.y = BOARD.ARC_CY + ny * minR;
              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                b.vx -= 1.5 * vn * nx;
                b.vy -= 1.5 * vn * ny;
              }
            }
          }
        }

        // 3. 底部傾斜導流板 → 導向中央 Drain
        collideCircleSegment(b, 46, 706, 240, 774, 0.35);
        collideCircleSegment(b, 526, 706, 332, 774, 0.35);

        // 4. 中央 LCD 顯示框外殼 + 頂部導流屋頂
        const lcd = BOARD.LCD;
        collideCircleRoundedRect(b, lcd.x, lcd.y, lcd.w, lcd.h, lcd.r, 0.5);
        // LCD 頂部三角導流簷
        collideCircleSegment(b, lcd.x + 12, lcd.y + 4, BOARD.CX, lcd.y - 20, 0.56);
        collideCircleSegment(b, BOARD.CX, lcd.y - 20, lcd.x + lcd.w - 12, lcd.y + 4, 0.56);

        // 5. 右打ち通道內隔板 (x = 460, 引導右打ち鋼珠流過獎勵閘門再切向大入賞口!)
        collideCircleSegment(b, 456, 250, 456, 360, 0.45);
        collideCircleSegment(b, 524, 428, 424, 575, 0.5);

        // 6. 移動擋板
        if (movingGate && movingGate.active) {
          const hw = movingGate.w * 0.5;
          collideCircleRoundedRect(
            b,
            movingGate.x - hw,
            movingGate.y - movingGate.h * 0.5,
            movingGate.w,
            movingGate.h,
            4,
            0.68
          );
        }

        // 7. 鋼釘陣列
        for (const pin of machine.pins) {
          const dx = b.x - pin.x;
          const dy = b.y - pin.y;
          const minD = b.r + pin.r;
          const distSq = dx * dx + dy * dy;
          if (distSq < minD * minD && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            b.x = pin.x + nx * minD;
            b.y = pin.y + ny * minD;
            const vn = b.vx * nx + b.vy * ny;
            if (vn < 0) {
              const rest = pin.type === 'gold' ? 0.72 : 0.56;
              b.vx -= (1 + rest) * vn * nx;
              b.vy -= (1 + rest) * vn * ny;
              // 防止正垂直卡頂
              if (Math.abs(nx) < 0.06 && ny < -0.9) {
                b.vx += (Math.random() < 0.5 ? -1 : 1) * 42;
              }
              if (b.hitCooldown <= 0 && Math.abs(vn) > 55) {
                b.hitCooldown = 0.05;
                callbacks.onPinHit(b, pin, Math.abs(vn));
              }
            }
          }
        }

        // 8. 旋轉風車葉片
        for (const wm of windmills) {
          const dx = b.x - wm.x;
          const dy = b.y - wm.y;
          const dist = Math.hypot(dx, dy);
          if (dist < wm.r + b.r + 4) {
            // 中心軸
            const hubD = b.r + 5;
            if (dist < hubD && dist > 1e-4) {
              const nx = dx / dist;
              const ny = dy / dist;
              b.x = wm.x + nx * hubD;
              b.y = wm.y + ny * hubD;
            }
            // 4片葉片
            for (let k = 0; k < 4; k++) {
              const a = wm.angle + k * (Math.PI * 0.5);
              const ex = wm.x + Math.cos(a) * wm.r;
              const ey = wm.y + Math.sin(a) * wm.r;
              const hit = collideCircleSegment(b, wm.x, wm.y, ex, ey, 0.62);
              if (hit > 20) {
                // 給予風車旋轉切線推動力
                const tx = -Math.sin(a);
                const ty = Math.cos(a);
                b.vx += tx * wm.speed * 42;
                b.vy += ty * wm.speed * 42;
                if (b.hitCooldown <= 0) {
                  b.hitCooldown = 0.1;
                  callbacks.onWindmillHit(b, wm);
                }
              }
            }
          }
        }

        // 9. 彈力霓虹保險桿 (Bumpers)
        for (const bmp of machine.bumpers) {
          const dx = b.x - bmp.x;
          const dy = b.y - bmp.y;
          const minD = b.r + bmp.r;
          const distSq = dx * dx + dy * dy;
          if (distSq < minD * minD && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            b.x = bmp.x + nx * minD;
            b.y = bmp.y + ny * minD;
            const bounce = Math.max(390, Math.hypot(b.vx, b.vy) * 1.05);
            b.vx = nx * bounce;
            b.vy = ny * bounce;
            if (b.hitCooldown <= 0) {
              b.hitCooldown = 0.08;
              callbacks.onBumperHit(b, bmp);
            }
          }
        }

        // 10. 檢查各入賞口 (只會在最後子步判定一次避免重複)
        if (s === SUBSTEPS - 1 && !b.dead) {
          // 鬱金香入賞口
          for (const tl of tulips) {
            const halfW = (tl.w + (tl.openW - tl.w) * tl.openAnim) * 0.5;
            if (
              Math.abs(b.x - tl.x) < halfW &&
              Math.abs(b.y - tl.y) < 15 &&
              tl.cooldown <= 0
            ) {
              b.dead = true;
              callbacks.onTulipHit(b, tl);
              break;
            }
          }
          if (b.dead) continue;

          // 右打ち獎勵閘門 (不吞珠，穿過直接拿獎 + 彈向大入賞口!)
          const rg = BOARD.RIGHT_GATE;
          if (
            !b.passedRightGate &&
            Math.abs(b.x - rg.x) < rg.w * 0.6 &&
            Math.abs(b.y - rg.y) < 16
          ) {
            b.passedRightGate = true;
            callbacks.onRightGatePass(b);
          }

          // Start Chucker (ヘソ入賞口)
          const sc = BOARD.START_CHUCKER;
          if (Math.abs(b.x - sc.x) < sc.w * 0.5 && Math.abs(b.y - sc.y) < 16) {
            b.dead = true;
            callbacks.onStartChuckerHit(b);
            continue;
          }

          // 大入賞口 (Attacker Gate) — 僅於開啟時吞入並爆發回饋
          if (attackerOpen) {
            const att = BOARD.ATTACKER;
            if (Math.abs(b.x - att.x) < att.w * 0.5 && Math.abs(b.y - att.y) < 18) {
              b.dead = true;
              callbacks.onAttackerHit(b);
              continue;
            }
          }

          // 底部 Drain 流出
          if (b.y > BOARD.DRAIN_Y) {
            b.dead = true;
            callbacks.onDrain(b);
            continue;
          }
        }

        // 防卡珠微震偵測
        if (s === SUBSTEPS - 1 && !b.dead) {
          const spd = Math.hypot(b.vx, b.vy);
          if (spd < 22) {
            b.stuckTimer += dt;
            if (b.stuckTimer > 0.45) {
              b.vx += (Math.random() < 0.5 ? -1 : 1) * 115;
              b.vy -= 120;
              b.stuckTimer = 0;
            }
          } else {
            b.stuckTimer = 0;
          }
        }
      }

      // 輕量珠對珠彈性碰撞 (讓大量鋼珠群更有真實感)
      for (let i = 0; i < balls.length; i++) {
        const a = balls[i];
        if (a.dead || a.rail) continue;
        for (let j = i + 1; j < balls.length; j++) {
          const b = balls[j];
          if (b.dead || b.rail) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minD = a.r + b.r;
          const distSq = dx * dx + dy * dy;
          if (distSq < minD * minD && distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minD - dist) * 0.5;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const vn = rvx * nx + rvy * ny;
            if (vn < 0) {
              const imp = -0.8 * vn;
              a.vx -= imp * nx;
              a.vy -= imp * ny;
              b.vx += imp * nx;
              b.vy += imp * ny;
            }
          }
        }
      }
    }

    // 清除已死亡鋼珠
    for (let i = balls.length - 1; i >= 0; i--) {
      if (balls[i].dead) balls.splice(i, 1);
    }
  }

  return {
    powerToSpeed,
    predictLaunchArc,
    step
  };
})();
