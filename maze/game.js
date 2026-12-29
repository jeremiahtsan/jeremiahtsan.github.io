(() => {
  "use strict";

  const BEST_KEY = "coin_maze_best_v1";

  // DOM refs
  const boardWrap = document.getElementById("boardWrap");
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const levelVal = document.getElementById("levelVal");
  const coinsVal = document.getElementById("coinsVal");
  const scoreVal = document.getElementById("scoreVal");
  const bestVal = document.getElementById("bestVal");
  const timeVal = document.getElementById("timeVal");
  const heartsEl = document.getElementById("hearts");
  const soundBtn = document.getElementById("soundBtn");
  const soundOnIcon = document.getElementById("soundOnIcon");
  const soundOffIcon = document.getElementById("soundOffIcon");
  const restartBtn = document.getElementById("restartBtn");
  const bannerEl = document.getElementById("banner");

  const overlay = document.getElementById("overlay");
  const cardBadge = document.getElementById("cardBadge");
  const cardTitle = document.getElementById("cardTitle");
  const cardBody = document.getElementById("cardBody");
  const cardStats = document.getElementById("cardStats");
  const playBtn = document.getElementById("playBtn");
  const dpad = document.getElementById("dpad");

  // --- Audio (Web Audio API synth) ---
  let audioCtx = null;
  let muted = false;

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration, type = "sine", gainPeak = 0.12, endFreq = null) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function sfxCoin(combo) {
    const boost = Math.min(combo, 10) * 42;
    playTone(580 + boost, 0.11, "triangle", 0.11, 880 + boost);
  }

  function sfxGem() {
    playTone(660, 0.12, "triangle", 0.11, 990);
    setTimeout(() => playTone(990, 0.18, "sine", 0.1, 1320), 65);
  }

  function sfxUnlock() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      setTimeout(() => playTone(n, 0.22, "triangle", 0.09), i * 70);
    });
  }

  function sfxHit() {
    playTone(180, 0.26, "sawtooth", 0.11, 65);
  }

  function sfxWin() {
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    notes.forEach((n, i) => {
      setTimeout(() => playTone(n, 0.25, "triangle", 0.11), i * 85);
    });
  }

  // --- Game state ---
  const DIRS = {
    up: { dx: 0, dy: -1 },
    down: { dx: 0, dy: 1 },
    left: { dx: -1, dy: 0 },
    right: { dx: 1, dy: 0 },
  };

  const game = {
    mode: "title", // title | playing | paused | levelclear | gameover
    level: 1,
    score: 0,
    levelStartScore: 0,
    best: Number(localStorage.getItem(BEST_KEY) || 0),
    lives: 3,
    maxLives: 3,
    elapsed: 0,
    levelTime: 0,
    cols: 15,
    rows: 11,
    grid: [], // 1 = wall, 0 = floor
    coins: [], // { c, r, collected, gem, phase }
    totalCoins: 0,
    collectedCoins: 0,
    portal: { c: 0, r: 0, unlocked: false },
    player: {
      c: 1,
      r: 1,
      x: 1,
      y: 1,
      facing: { dx: 1, dy: 0 },
      moving: false,
      fromX: 1,
      fromY: 1,
      toX: 1,
      toY: 1,
      progress: 0,
      moveDuration: 0.135,
      invuln: 0,
      bobPhase: 0,
    },
    enemies: [], // { x, y, fromC, fromR, toC, toR, progress, speed, dir }
    particles: [],
    popups: [],
    trail: [],
    combo: 0,
    comboTimer: 0,
    shake: 0,
    time: 0,
    cellSize: 40,
    offsetX: 0,
    offsetY: 0,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    heldDirs: [],
    queuedDir: null,
    bannerTimer: null,
  };

  // --- Banner helper ---
  function showBanner(text, ms = 1800) {
    bannerEl.textContent = text;
    bannerEl.classList.add("show");
    clearTimeout(game.bannerTimer);
    game.bannerTimer = setTimeout(() => bannerEl.classList.remove("show"), ms);
  }

  // --- Maze generation (recursive backtracker + braid loops) ---
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function generateMaze(cols, rows) {
    // Ensure odd dimensions so walls cleanly frame corridors
    const W = cols % 2 === 0 ? cols + 1 : cols;
    const H = rows % 2 === 0 ? rows + 1 : rows;
    const grid = Array.from({ length: H }, () => Array(W).fill(1));

    const stack = [[1, 1]];
    grid[1][1] = 0;

    const steps = [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ];

    while (stack.length > 0) {
      const [cx, cy] = stack[stack.length - 1];
      const neighbors = [];
      for (const [dx, dy] of steps) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx > 0 && nx < W - 1 && ny > 0 && ny < H - 1 && grid[ny][nx] === 1) {
          neighbors.push([nx, ny, cx + dx / 2, cy + dy / 2]);
        }
      }
      if (neighbors.length === 0) {
        stack.pop();
      } else {
        const [nx, ny, wx, wy] = neighbors[Math.floor(Math.random() * neighbors.length)];
        grid[wy][wx] = 0;
        grid[ny][nx] = 0;
        stack.push([nx, ny]);
      }
    }

    // Braid ~20% of interior walls separating corridors so players get fun loops
    const candidates = [];
    for (let r = 1; r < H - 1; r++) {
      for (let c = 1; c < W - 1; c++) {
        if (grid[r][c] !== 1) continue;
        const horiz = grid[r][c - 1] === 0 && grid[r][c + 1] === 0;
        const vert = grid[r - 1][c] === 0 && grid[r + 1][c] === 0;
        if (horiz || vert) candidates.push([c, r]);
      }
    }
    shuffle(candidates);
    const openCount = Math.floor(candidates.length * 0.22);
    for (let i = 0; i < openCount; i++) {
      const [c, r] = candidates[i];
      grid[r][c] = 0;
    }

    return { grid, cols: W, rows: H };
  }

  function findDistances(grid, startC, startR) {
    const H = grid.length;
    const W = grid[0].length;
    const dist = Array.from({ length: H }, () => Array(W).fill(-1));
    const queue = [[startC, startR]];
    dist[startR][startC] = 0;

    for (let head = 0; head < queue.length; head++) {
      const [c, r] = queue[head];
      for (const d of Object.values(DIRS)) {
        const nc = c + d.dx;
        const nr = r + d.dy;
        if (nr >= 0 && nr < H && nc >= 0 && nc < W && grid[nr][nc] === 0 && dist[nr][nc] === -1) {
          dist[nr][nc] = dist[r][c] + 1;
          queue.push([nc, nr]);
        }
      }
    }
    return dist;
  }

  // --- Level setup ---
  function setupLevel(level, isRestart = false) {
    game.level = level;
    if (isRestart) {
      game.score = game.levelStartScore;
    } else {
      game.levelStartScore = game.score;
    }
    // Grow maze gently with level, capped so cells stay crisp & readable
    const targetCols = Math.min(23, 13 + (level - 1) * 2);
    const targetRows = Math.min(15, 9 + (level - 1) * 2);
    const { grid, cols, rows } = generateMaze(targetCols, targetRows);

    game.grid = grid;
    game.cols = cols;
    game.rows = rows;

    // Player starts at (1, 1)
    game.player.c = 1;
    game.player.r = 1;
    game.player.x = 1;
    game.player.y = 1;
    game.player.fromX = 1;
    game.player.fromY = 1;
    game.player.toX = 1;
    game.player.toY = 1;
    game.player.moving = false;
    game.player.progress = 0;
    game.player.invuln = level === 1 ? 0 : 0.8;
    game.player.facing = { dx: 1, dy: 0 };

    // Portal goes at the farthest reachable tile from start
    const dist = findDistances(grid, 1, 1);
    let farC = cols - 2;
    let farR = rows - 2;
    let maxDist = -1;
    const walkable = [];

    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        if (grid[r][c] === 0 && dist[r][c] >= 0) {
          walkable.push({ c, r, d: dist[r][c] });
          if (dist[r][c] > maxDist) {
            maxDist = dist[r][c];
            farC = c;
            farR = r;
          }
        }
      }
    }

    game.portal = { c: farC, r: farR, unlocked: false };

    // Place coins along corridors (keep start & portal clear)
    // Mark a few far dead-ends as bonus ruby/star gems worth 50 pts
    const deadEnds = walkable.filter(({ c, r }) => {
      if ((c === 1 && r === 1) || (c === farC && r === farR)) return false;
      let open = 0;
      for (const d of Object.values(DIRS)) {
        if (grid[r + d.dy]?.[c + d.dx] === 0) open++;
      }
      return open === 1;
    });
    shuffle(deadEnds);
    const gemSet = new Set(
      deadEnds.slice(0, Math.min(3, Math.max(1, level))).map((p) => `${p.c},${p.r}`)
    );

    // Every other reachable tile (weighted cleanly so coins feel abundant yet rewarding)
    game.coins = [];
    for (const { c, r } of walkable) {
      if ((c === 1 && r === 1) || (c === farC && r === farR)) continue;
      const isGem = gemSet.has(`${c},${r}`);
      if (isGem || (c + r) % 2 === 0 || Math.random() < 0.35) {
        game.coins.push({
          c,
          r,
          collected: false,
          gem: isGem,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    // Guarantee at least 10 coins even on tiny maps
    if (game.coins.length < 10) {
      for (const { c, r } of walkable) {
        if ((c === 1 && r === 1) || (c === farC && r === farR)) continue;
        if (!game.coins.some((coin) => coin.c === c && coin.r === r)) {
          game.coins.push({ c, r, collected: false, gem: false, phase: Math.random() * Math.PI * 2 });
        }
        if (game.coins.length >= 12) break;
      }
    }

    game.totalCoins = game.coins.length;
    game.collectedCoins = 0;

    // Spawn gentle patrolling sentinels starting Level 2
    game.enemies = [];
    const enemyCount = level === 1 ? 0 : Math.min(4, level - 1);
    const farSpots = walkable.filter((p) => p.d >= 6 && !(p.c === farC && p.r === farR));
    shuffle(farSpots);
    for (let i = 0; i < enemyCount && i < farSpots.length; i++) {
      const spot = farSpots[i];
      game.enemies.push({
        c: spot.c,
        r: spot.r,
        x: spot.c,
        y: spot.r,
        fromC: spot.c,
        fromR: spot.r,
        toC: spot.c,
        toR: spot.r,
        progress: 1,
        speed: 2.3 + Math.min(1.8, (level - 2) * 0.32),
        dir: { dx: 0, dy: 0 },
      });
    }

    game.particles = [];
    game.popups = [];
    game.trail = [];
    game.combo = 0;
    game.comboTimer = 0;
    game.levelTime = 0;
    game.queuedDir = null;
    game.heldDirs = [];

    resizeCanvas();
    updateHUD();
  }

  // --- HUD updates ---
  function formatTime(secs) {
    const s = Math.floor(secs);
    const m = Math.floor(s / 60);
    const rem = String(s % 60).padStart(2, "0");
    return `${m}:${rem}`;
  }

  function renderHearts() {
    heartsEl.innerHTML = "";
    for (let i = 0; i < game.maxLives; i++) {
      const span = document.createElement("span");
      span.className = "heart" + (i >= game.lives ? " lost" : "");
      span.innerHTML =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
      heartsEl.appendChild(span);
    }
  }

  function updateHUD() {
    levelVal.textContent = String(game.level);
    coinsVal.textContent = `${game.collectedCoins} / ${game.totalCoins}`;
    scoreVal.textContent = String(game.score);
    if (game.score > game.best) {
      game.best = game.score;
      try {
        localStorage.setItem(BEST_KEY, String(game.best));
      } catch {}
    }
    bestVal.textContent = String(game.best);
    timeVal.textContent = formatTime(game.elapsed);
    renderHearts();
  }

  // --- Overlay screens ---
  function showOverlay(badge, title, bodyHtml, btnLabel, stats = null) {
    cardBadge.textContent = badge;
    cardTitle.textContent = title;
    cardBody.innerHTML = bodyHtml;
    playBtn.textContent = btnLabel;
    if (stats) {
      cardStats.hidden = false;
      cardStats.innerHTML = stats
        .map(
          (s) =>
            `<div class="stat-box"><span class="s-label">${s.label}</span><span class="s-val">${s.val}</span></div>`
        )
        .join("");
    } else {
      cardStats.hidden = true;
      cardStats.innerHTML = "";
    }
    overlay.hidden = false;
  }

  function hideOverlay() {
    overlay.hidden = true;
  }

  function startNewGame() {
    ensureAudio();
    game.score = 0;
    game.lives = game.maxLives;
    game.elapsed = 0;
    setupLevel(1);
    game.mode = "playing";
    hideOverlay();
  }

  function advanceLevel() {
    ensureAudio();
    setupLevel(game.level + 1);
    game.mode = "playing";
    hideOverlay();
    if (game.level === 2) {
      showBanner("Watch out for patrolling sentinels!", 2400);
    }
  }

  function togglePause() {
    if (game.mode === "playing") {
      game.mode = "paused";
      showOverlay(
        "PAUSED",
        "Take a breather",
        "Press <strong>P</strong> or click Resume to jump back into the maze.",
        "Resume"
      );
    } else if (game.mode === "paused") {
      game.mode = "playing";
      hideOverlay();
    }
  }

  // --- Particles & Popups ---
  function spawnBurst(x, y, color, count = 10) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 1.4 + Math.random() * 2.6;
      game.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.4 + Math.random() * 0.25,
        maxLife: 0.65,
        color,
        size: 2.5 + Math.random() * 2.5,
      });
    }
  }

  function spawnPopup(x, y, text, color = "#fef08a") {
    game.popups.push({ x, y, text, color, life: 0.75, maxLife: 0.75 });
  }

  // --- Canvas sizing ---
  function resizeCanvas() {
    const rect = boardWrap.getBoundingClientRect();
    const pad = 18;
    const availW = Math.max(120, rect.width - pad * 2);
    const availH = Math.max(120, rect.height - pad * 2);

    const cellSize = Math.floor(Math.min(availW / game.cols, availH / game.rows));
    const clampedCell = Math.max(18, Math.min(54, cellSize));
    const drawW = clampedCell * game.cols;
    const drawH = clampedCell * game.rows;

    game.cellSize = clampedCell;
    game.dpr = Math.min(window.devicePixelRatio || 1, 2);
    game.offsetX = 0;
    game.offsetY = 0;

    canvas.width = Math.round(drawW * game.dpr);
    canvas.height = Math.round(drawH * game.dpr);
    canvas.style.width = `${drawW}px`;
    canvas.style.height = `${drawH}px`;
    ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
  }

  // --- Movement & input ---
  function canWalk(c, r) {
    return (
      r >= 0 &&
      r < game.rows &&
      c >= 0 &&
      c < game.cols &&
      game.grid[r][c] === 0
    );
  }

  function tryStartMove(dirKey) {
    const d = DIRS[dirKey];
    if (!d) return false;
    const p = game.player;
    const nc = p.c + d.dx;
    const nr = p.r + d.dy;
    if (!canWalk(nc, nr)) return false;

    p.facing = d;
    p.fromX = p.c;
    p.fromY = p.r;
    p.toX = nc;
    p.toY = nr;
    p.c = nc;
    p.r = nr;
    p.moving = true;
    p.progress = 0;
    game.trail.push({ x: p.fromX, y: p.fromY, life: 0.35 });
    return true;
  }

  function collectAt(c, r) {
    for (const coin of game.coins) {
      if (coin.collected || coin.c !== c || coin.r !== r) continue;
      coin.collected = true;
      game.collectedCoins++;
      game.combo = game.comboTimer > 0 ? Math.min(10, game.combo + 1) : 1;
      game.comboTimer = 1.6;

      const base = coin.gem ? 50 : 10;
      const bonus = coin.gem ? 0 : Math.min(15, (game.combo - 1) * 2);
      const pts = base + bonus;
      game.score += pts;

      if (coin.gem) {
        sfxGem();
        spawnBurst(c, r, "#38bdf8", 16);
        spawnPopup(c, r, `+${pts}`, "#7dd3fc");
      } else {
        sfxCoin(game.combo);
        spawnBurst(c, r, "#facc15", 10);
        spawnPopup(c, r, game.combo >= 3 ? `+${pts} ×${game.combo}` : `+${pts}`, "#fef08a");
      }

      if (game.collectedCoins === game.totalCoins && !game.portal.unlocked) {
        game.portal.unlocked = true;
        sfxUnlock();
        spawnBurst(game.portal.c, game.portal.r, "#2dd4bf", 22);
        showBanner("All coins collected! Head to the glowing portal!");
      }

      updateHUD();
    }

    // Check exit portal
    if (game.portal.unlocked && c === game.portal.c && r === game.portal.r) {
      const timeBonus = Math.max(20, Math.round(180 - game.levelTime * 3));
      game.score += timeBonus;
      sfxWin();
      game.mode = "levelclear";
      updateHUD();
      showOverlay(
        `LEVEL ${game.level} CLEAR`,
        "Maze Conquered!",
        "Every coin collected and the portal reached. Ready for a bigger maze?",
        `Next Level`,
        [
          { label: "TIME", val: formatTime(game.levelTime) },
          { label: "BONUS", val: `+${timeBonus}` },
          { label: "SCORE", val: game.score },
        ]
      );
    }
  }

  // --- Enemy AI ---
  function updateEnemies(dt) {
    for (const e of game.enemies) {
      if (e.progress >= 1) {
        e.c = e.toC;
        e.r = e.toR;
        e.fromC = e.c;
        e.fromR = e.r;
        e.progress = 0;

        // Pick a valid neighbor, preferring not to immediately reverse
        const options = Object.values(DIRS).filter((d) => canWalk(e.c + d.dx, e.r + d.dy));
        let choices = options.filter((d) => !(d.dx === -e.dir.dx && d.dy === -e.dir.dy));
        if (choices.length === 0) choices = options;

        const pick = choices[Math.floor(Math.random() * choices.length)] || { dx: 0, dy: 0 };
        e.dir = pick;
        e.toC = e.c + pick.dx;
        e.toR = e.r + pick.dy;
      }

      e.progress = Math.min(1, e.progress + dt * e.speed);
      e.x = e.fromC + (e.toC - e.fromC) * e.progress;
      e.y = e.fromR + (e.toR - e.fromR) * e.progress;

      // Collision with player
      if (game.player.invuln <= 0) {
        const dist = Math.hypot(e.x - game.player.x, e.y - game.player.y);
        if (dist < 0.56) {
          game.lives--;
          game.player.invuln = 1.6;
          game.shake = 0.28;
          game.combo = 0;
          sfxHit();
          spawnBurst(game.player.x, game.player.y, "#fb7185", 18);
          updateHUD();

          if (game.lives <= 0) {
            game.mode = "gameover";
            showOverlay(
              "GAME OVER",
              "Caught in the maze!",
              "You ran out of hearts. Give a fresh maze another run!",
              "Play Again",
              [
                { label: "LEVEL", val: game.level },
                { label: "SCORE", val: game.score },
                { label: "BEST", val: game.best },
              ]
            );
            return;
          } else {
            showBanner(`Ouch! ${game.lives} ${game.lives === 1 ? "heart" : "hearts"} left`, 1300);
          }
        }
      }
    }
  }

  // --- Main loop ---
  let lastTs = performance.now();

  function update(dt) {
    game.time += dt;

    // Update particles & popups even during brief transitions
    for (let i = game.particles.length - 1; i >= 0; i--) {
      const pt = game.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.92;
      pt.vy *= 0.92;
      pt.life -= dt;
      if (pt.life <= 0) game.particles.splice(i, 1);
    }
    for (let i = game.popups.length - 1; i >= 0; i--) {
      const pop = game.popups[i];
      pop.y -= dt * 1.15;
      pop.life -= dt;
      if (pop.life <= 0) game.popups.splice(i, 1);
    }
    for (let i = game.trail.length - 1; i >= 0; i--) {
      game.trail[i].life -= dt;
      if (game.trail[i].life <= 0) game.trail.splice(i, 1);
    }
    if (game.shake > 0) game.shake = Math.max(0, game.shake - dt);

    if (game.mode !== "playing") return;

    game.elapsed += dt;
    game.levelTime += dt;
    timeVal.textContent = formatTime(game.elapsed);

    if (game.comboTimer > 0) {
      game.comboTimer -= dt;
      if (game.comboTimer <= 0) game.combo = 0;
    }

    const p = game.player;
    if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);

    if (p.moving) {
      p.progress += dt / p.moveDuration;
      p.bobPhase += dt * 18;
      if (p.progress >= 1) {
        p.progress = 1;
        p.x = p.toX;
        p.y = p.toY;
        p.moving = false;
        collectAt(p.c, p.r);
      } else {
        // Slight ease for crisp snappy tile movement
        const t = p.progress;
        p.x = p.fromX + (p.toX - p.fromX) * t;
        p.y = p.fromY + (p.toY - p.fromY) * t;
        // Collect early when crossing near tile center
        if (p.progress >= 0.65) {
          collectAt(p.c, p.r);
        }
      }
    }

    if (!p.moving && game.mode === "playing") {
      // Corner-friendly input priority: queued direction first, then most recent held direction
      if (game.queuedDir && tryStartMove(game.queuedDir)) {
        game.queuedDir = null;
      } else {
        for (let i = game.heldDirs.length - 1; i >= 0; i--) {
          if (tryStartMove(game.heldDirs[i])) break;
        }
      }
    }

    if (game.mode === "playing") {
      updateEnemies(dt);
    }
  }

  // --- Drawing ---
  function drawRoundedRect(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function render() {
    const s = game.cellSize;
    const W = game.cols * s;
    const H = game.rows * s;

    ctx.save();
    if (game.shake > 0) {
      const mag = game.shake * 22;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    // Floor base
    ctx.fillStyle = "#121a2d";
    ctx.fillRect(0, 0, W, H);

    // Subtle tile checkerboard for spatial readability
    for (let r = 0; r < game.rows; r++) {
      for (let c = 0; c < game.cols; c++) {
        if (game.grid[r][c] === 0 && (r + c) % 2 === 0) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
          ctx.fillRect(c * s, r * s, s, s);
        }
      }
    }

    // Walls with tactile bevel highlight
    for (let r = 0; r < game.rows; r++) {
      for (let c = 0; c < game.cols; c++) {
        if (game.grid[r][c] !== 1) continue;
        const x = c * s;
        const y = r * s;
        ctx.fillStyle = "#1f2b47";
        ctx.fillRect(x, y, s, s);

        // Top highlight if open above
        if (r > 0 && game.grid[r - 1][c] === 0) {
          ctx.fillStyle = "rgba(148, 179, 255, 0.16)";
          ctx.fillRect(x, y, s, Math.max(2, s * 0.12));
        }
        // Bottom shadow lip if open below
        if (r < game.rows - 1 && game.grid[r + 1][c] === 0) {
          ctx.fillStyle = "rgba(5, 8, 16, 0.45)";
          ctx.fillRect(x, y + s - Math.max(3, s * 0.16), s, Math.max(3, s * 0.16));
        }

        // Inner bevel cap
        drawRoundedRect(x + 2, y + 2, s - 4, s - 4, Math.max(3, s * 0.16));
        ctx.fillStyle = "#263558";
        ctx.fill();
      }
    }

    // Soft trail behind player
    for (const tr of game.trail) {
      const a = (tr.life / 0.35) * 0.28;
      ctx.fillStyle = `rgba(56, 189, 248, ${a})`;
      ctx.beginPath();
      ctx.arc((tr.x + 0.5) * s, (tr.y + 0.5) * s, s * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }

    // Exit portal
    const px = (game.portal.c + 0.5) * s;
    const py = (game.portal.r + 0.5) * s;
    const pulse = 0.5 + 0.5 * Math.sin(game.time * 4.5);
    if (game.portal.unlocked) {
      const grad = ctx.createRadialGradient(px, py, s * 0.08, px, py, s * 0.56);
      grad.addColorStop(0, "rgba(153, 246, 228, 0.95)");
      grad.addColorStop(0.5, "rgba(45, 212, 191, 0.5)");
      grad.addColorStop(1, "rgba(45, 212, 191, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, s * (0.48 + pulse * 0.08), 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "#99f6e4";
      ctx.lineWidth = Math.max(2, s * 0.07);
      ctx.beginPath();
      ctx.arc(px, py, s * (0.28 + pulse * 0.05), game.time * 2, game.time * 2 + Math.PI * 1.65);
      ctx.stroke();

      ctx.fillStyle = "#ecfeff";
      ctx.beginPath();
      ctx.arc(px, py, s * 0.12, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = Math.max(2, s * 0.06);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(px, py, s * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small lock dot
      ctx.fillStyle = "rgba(148, 163, 184, 0.45)";
      drawRoundedRect(px - s * 0.1, py - s * 0.06, s * 0.2, s * 0.16, 3);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px, py - s * 0.06, s * 0.07, Math.PI, 0);
      ctx.stroke();
    }

    // Coins & Gems
    for (const coin of game.coins) {
      if (coin.collected) continue;
      const cx = (coin.c + 0.5) * s;
      const bob = Math.sin(game.time * 3.8 + coin.phase) * s * 0.05;
      const cy = (coin.r + 0.5) * s + bob;

      if (coin.gem) {
        // Glowing diamond gem
        const r = s * 0.26;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.shadowColor = "rgba(56, 189, 248, 0.85)";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.78, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.78, 0);
        ctx.closePath();
        const gg = ctx.createLinearGradient(-r, -r, r, r);
        gg.addColorStop(0, "#e0f2fe");
        gg.addColorStop(0.5, "#38bdf8");
        gg.addColorStop(1, "#0284c7");
        ctx.fillStyle = gg;
        ctx.fill();
        ctx.restore();
      } else {
        // Spinning gold coin
        const spin = Math.cos(game.time * 3.2 + coin.phase);
        const rx = Math.max(s * 0.06, Math.abs(spin) * s * 0.21);
        const ry = s * 0.21;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.shadowColor = "rgba(250, 204, 21, 0.65)";
        ctx.shadowBlur = 8;
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        if (rx > s * 0.1) {
          ctx.fillStyle = "#fef08a";
          ctx.beginPath();
          ctx.ellipse(-rx * 0.18, -ry * 0.12, rx * 0.42, ry * 0.52, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Patrolling sentinels
    for (const e of game.enemies) {
      const ex = (e.x + 0.5) * s;
      const ey = (e.y + 0.5) * s;
      const r = s * 0.31;

      ctx.save();
      ctx.translate(ex, ey);
      ctx.shadowColor = "rgba(251, 113, 133, 0.7)";
      ctx.shadowBlur = 12;

      // Spiked diamond silhouette
      ctx.fillStyle = "#fb7185";
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * 2 * i) / 8 + game.time * 2.2;
        const rad = i % 2 === 0 ? r : r * 0.62;
        const vx = Math.cos(ang) * rad;
        const vy = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fill();

      // Core eye
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#1e1b2e";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fecdd3";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player character
    const p = game.player;
    const blink = p.invuln > 0 && Math.floor(game.time * 16) % 2 === 0;
    const plx = (p.x + 0.5) * s;
    const ply = (p.y + 0.5) * s - Math.abs(Math.sin(p.bobPhase)) * (p.moving ? s * 0.04 : 0);
    const pr = s * 0.33;

    ctx.save();
    if (blink) ctx.globalAlpha = 0.45;
    ctx.translate(plx, ply);

    // Soft ground shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.beginPath();
    ctx.ellipse(0, pr * 0.85, pr * 0.72, pr * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glowing explorer orb
    ctx.shadowColor = "rgba(56, 189, 248, 0.65)";
    ctx.shadowBlur = 12;
    const pg = ctx.createRadialGradient(-pr * 0.3, -pr * 0.35, pr * 0.1, 0, 0, pr);
    pg.addColorStop(0, "#e0f2fe");
    pg.addColorStop(0.55, "#38bdf8");
    pg.addColorStop(1, "#0284c7");
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.fill();

    // Cute directional eyes
    ctx.shadowBlur = 0;
    const fx = p.facing.dx * pr * 0.24;
    const fy = p.facing.dy * pr * 0.24;
    const perpX = p.facing.dy === 0 ? 0 : pr * 0.24;
    const perpY = p.facing.dx === 0 ? 0 : pr * 0.24;

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(fx + perpX, fy + perpY, pr * 0.14, 0, Math.PI * 2);
    ctx.arc(fx - perpX, fy - perpY, pr * 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(fx + perpX - pr * 0.04, fy + perpY - pr * 0.04, pr * 0.055, 0, Math.PI * 2);
    ctx.arc(fx - perpX - pr * 0.04, fy - perpY - pr * 0.04, pr * 0.055, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Particles
    for (const pt of game.particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc((pt.x + 0.5) * s, (pt.y + 0.5) * s, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Score popups
    ctx.font = `800 ${Math.max(11, Math.round(s * 0.34))}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const pop of game.popups) {
      const a = Math.max(0, pop.life / pop.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, (pop.x + 0.5) * s, (pop.y + 0.3) * s);
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  function loop(ts) {
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  // --- Controls ---
  const KEY_TO_DIR = {
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    KeyW: "up",
    KeyS: "down",
    KeyA: "left",
    KeyD: "right",
  };

  function pressDir(dir) {
    ensureAudio();
    if (!game.heldDirs.includes(dir)) game.heldDirs.push(dir);
    game.queuedDir = dir;
  }

  function releaseDir(dir) {
    game.heldDirs = game.heldDirs.filter((d) => d !== dir);
  }

  window.addEventListener("keydown", (e) => {
    const dir = KEY_TO_DIR[e.code];
    if (dir) {
      e.preventDefault();
      pressDir(dir);
      return;
    }

    if (e.code === "KeyR") {
      if (game.mode === "playing" || game.mode === "paused") {
        setupLevel(game.level, true);
        game.mode = "playing";
        hideOverlay();
      }
    } else if (e.code === "KeyP" || e.code === "Escape") {
      togglePause();
    } else if ((e.code === "Enter" || e.code === "Space") && !overlay.hidden) {
      e.preventDefault();
      playBtn.click();
    }
  });

  window.addEventListener("keyup", (e) => {
    const dir = KEY_TO_DIR[e.code];
    if (dir) releaseDir(dir);
  });

  window.addEventListener("blur", () => {
    game.heldDirs = [];
  });

  // D-pad buttons
  dpad.querySelectorAll(".dpad-btn").forEach((btn) => {
    const dir = btn.dataset.dir;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      pressDir(dir);
    });
    btn.addEventListener("pointerup", () => releaseDir(dir));
    btn.addEventListener("pointercancel", () => releaseDir(dir));
    btn.addEventListener("pointerleave", () => releaseDir(dir));
  });

  // Swipe gestures on canvas
  let touchStart = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    touchStart = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!touchStart || e.pointerType !== "touch") return;
    const dx = e.clientX - touchStart.x;
    const dy = e.clientY - touchStart.y;
    if (Math.hypot(dx, dy) > 22) {
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
      game.queuedDir = dir;
      game.heldDirs = [dir];
      touchStart = { x: e.clientX, y: e.clientY };
    }
  });
  canvas.addEventListener("pointerup", () => {
    touchStart = null;
    game.heldDirs = [];
  });

  // Buttons
  playBtn.addEventListener("click", () => {
    if (game.mode === "title" || game.mode === "gameover") startNewGame();
    else if (game.mode === "levelclear") advanceLevel();
    else if (game.mode === "paused") togglePause();
  });

  restartBtn.addEventListener("click", () => {
    ensureAudio();
    setupLevel(game.level, true);
    game.mode = "playing";
    hideOverlay();
  });

  soundBtn.addEventListener("click", () => {
    muted = !muted;
    soundOnIcon.hidden = muted;
    soundOffIcon.hidden = !muted;
  });

  window.addEventListener("resize", () => resizeCanvas());

  // Initialize first preview maze behind title card
  setupLevel(1);
  requestAnimationFrame(loop);
})();
