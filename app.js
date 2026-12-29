(() => {
  "use strict";

  const STORAGE_KEY = "sketchpad_state_v1";
  const MAX_HISTORY = 45;

  // DOM elements
  const stage = document.getElementById("stage");
  const paperBg = document.getElementById("paperBg");
  const drawCanvas = document.getElementById("drawCanvas");
  const previewCanvas = document.getElementById("previewCanvas");
  const brushCursor = document.getElementById("brushCursor");

  const undoBtn = document.getElementById("undoBtn");
  const redoBtn = document.getElementById("redoBtn");
  const paperBtn = document.getElementById("paperBtn");
  const paperPopover = document.getElementById("paperPopover");
  const clearBtn = document.getElementById("clearBtn");
  const saveBtn = document.getElementById("saveBtn");

  const toolButtons = document.querySelectorAll(".tool-btn");
  const colorSwatches = document.querySelectorAll(".swatch");
  const customColor = document.getElementById("customColor");
  const colorIndicator = document.getElementById("colorIndicator");

  const sizeSlider = document.getElementById("sizeSlider");
  const sizeVal = document.getElementById("sizeVal");
  const sizePreview = document.getElementById("sizePreview");
  const opacitySlider = document.getElementById("opacitySlider");
  const opacityVal = document.getElementById("opacityVal");

  const paperSwatches = document.querySelectorAll(".paper-swatch");
  const patternButtons = document.querySelectorAll(".seg-btn");
  const toastEl = document.getElementById("toast");

  const ctx = drawCanvas.getContext("2d", { willReadFrequently: true });
  const pCtx = previewCanvas.getContext("2d");

  // App state
  const state = {
    tool: "brush",
    color: "#1e2028",
    size: 6,
    opacity: 1,
    paperColor: "#faf8f5",
    pattern: "none",
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    width: 0,
    height: 0,
    drawing: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    points: [],
    shiftKey: false,
    undoStack: [],
    redoStack: [],
    saveTimer: null,
    toastTimer: null,
  };

  // --- Utilities ---
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1500);
  }

  function isDarkColor(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return false;
    const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
    return luminance < 0.45;
  }

  function hexToRgb(hex) {
    const clean = hex.replace("#", "").trim();
    if (clean.length === 3) {
      return {
        r: parseInt(clean[0] + clean[0], 16),
        g: parseInt(clean[1] + clean[1], 16),
        b: parseInt(clean[2] + clean[2], 16),
      };
    }
    if (clean.length !== 6) return null;
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }

  function rgbToHex(r, g, b) {
    return (
      "#" +
      [r, g, b]
        .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
        .join("")
    );
  }

  function getPointerPos(e) {
    const rect = drawCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 0.5,
    };
  }

  // --- Canvas sizing (preserves artwork on resize) ---
  function resizeCanvas(restoreDataUrl = null) {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (width === 0 || height === 0) return;

    let backup = null;
    if (!restoreDataUrl && drawCanvas.width > 0 && drawCanvas.height > 0) {
      backup = document.createElement("canvas");
      backup.width = drawCanvas.width;
      backup.height = drawCanvas.height;
      backup.getContext("2d").drawImage(drawCanvas, 0, 0);
    }

    const oldDpr = state.dpr;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.dpr = dpr;
    state.width = width;
    state.height = height;

    drawCanvas.width = Math.round(width * dpr);
    drawCanvas.height = Math.round(height * dpr);
    previewCanvas.width = Math.round(width * dpr);
    previewCanvas.height = Math.round(height * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (restoreDataUrl) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, img.width / dpr, img.height / dpr);
      };
      img.src = restoreDataUrl;
    } else if (backup) {
      ctx.drawImage(backup, 0, 0, backup.width / oldDpr, backup.height / oldDpr);
    }
  }

  // --- History (Undo / Redo) ---
  function captureSnapshot() {
    return drawCanvas.toDataURL("image/png");
  }

  function pushUndo() {
    state.undoStack.push(captureSnapshot());
    if (state.undoStack.length > MAX_HISTORY) {
      state.undoStack.shift();
    }
    state.redoStack.length = 0;
    updateHistoryButtons();
  }

  function restoreSnapshot(dataUrl) {
    const img = new Image();
    img.onload = () => {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
      ctx.drawImage(img, 0, 0);
      ctx.restore();
      scheduleSave();
    };
    img.src = dataUrl;
  }

  function undo() {
    if (state.undoStack.length === 0) return;
    state.redoStack.push(captureSnapshot());
    const prev = state.undoStack.pop();
    restoreSnapshot(prev);
    updateHistoryButtons();
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    state.undoStack.push(captureSnapshot());
    const next = state.redoStack.pop();
    restoreSnapshot(next);
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    undoBtn.disabled = state.undoStack.length === 0;
    redoBtn.disabled = state.redoStack.length === 0;
  }

  // --- Persistence ---
  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      try {
        const payload = {
          image: drawCanvas.toDataURL("image/png"),
          paperColor: state.paperColor,
          pattern: state.pattern,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors gracefully
      }
    }, 350);
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed.paperColor) applyPaperColor(parsed.paperColor, false);
      if (parsed.pattern) applyPattern(parsed.pattern, false);
      return parsed.image || null;
    } catch {
      return null;
    }
  }

  // --- Tool & Style helpers ---
  function setTool(tool) {
    state.tool = tool;
    toolButtons.forEach((btn) => {
      const active = btn.dataset.tool === tool;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", String(active));
    });

    stage.classList.remove("cursor-crosshair", "cursor-picker");
    if (tool === "eyedropper") {
      stage.classList.add("cursor-picker");
      brushCursor.classList.remove("visible");
    } else if (tool === "fill" || tool === "line" || tool === "rect" || tool === "ellipse") {
      stage.classList.add("cursor-crosshair");
      brushCursor.classList.remove("visible");
    }
    updateSizePreview();
  }

  function setColor(hex) {
    state.color = hex;
    customColor.value = hex;
    colorIndicator.style.setProperty("--selected-color", hex);
    const normalized = hex.toLowerCase();
    colorSwatches.forEach((s) => {
      s.classList.toggle("active", s.dataset.color.toLowerCase() === normalized);
    });
    updateSizePreview();
  }

  function updateSizePreview() {
    const px = Math.max(4, Math.min(20, state.size));
    sizePreview.style.width = `${px}px`;
    sizePreview.style.height = `${px}px`;
    sizePreview.style.background = state.tool === "eraser" ? "transparent" : state.color;
    sizePreview.style.border =
      state.tool === "eraser" ? "1.5px solid var(--text)" : "none";
    sizeVal.textContent = String(state.size);
    opacityVal.textContent = `${Math.round(state.opacity * 100)}%`;
    updateBrushCursorStyle();
  }

  function updateBrushCursorStyle() {
    const effectiveSize =
      state.tool === "highlighter" ? Math.max(state.size * 2.2, 12) : state.size;
    const displaySize = Math.max(4, effectiveSize);
    brushCursor.style.width = `${displaySize}px`;
    brushCursor.style.height = `${displaySize}px`;
  }

  function applyPaperColor(hex, persist = true) {
    state.paperColor = hex;
    document.documentElement.style.setProperty("--bg", hex);
    paperBg.style.backgroundColor = hex;
    const dark = isDarkColor(hex);
    document.body.classList.toggle("dark-paper", dark);
    paperSwatches.forEach((s) => {
      s.classList.toggle("active", s.dataset.bg.toLowerCase() === hex.toLowerCase());
    });
    if (persist) scheduleSave();
  }

  function applyPattern(pattern, persist = true) {
    state.pattern = pattern;
    paperBg.classList.remove("pattern-dots", "pattern-grid");
    if (pattern === "dots") paperBg.classList.add("pattern-dots");
    if (pattern === "grid") paperBg.classList.add("pattern-grid");
    patternButtons.forEach((b) => {
      b.classList.toggle("active", b.dataset.pattern === pattern);
    });
    if (persist) scheduleSave();
  }

  // --- Drawing primitives ---
  function configureStroke(targetCtx, tool) {
    targetCtx.lineCap = "round";
    targetCtx.lineJoin = "round";
    if (tool === "eraser") {
      targetCtx.globalCompositeOperation = "destination-out";
      targetCtx.strokeStyle = "rgba(0,0,0,1)";
      targetCtx.fillStyle = "rgba(0,0,0,1)";
      targetCtx.globalAlpha = 1;
      targetCtx.lineWidth = state.size;
    } else if (tool === "highlighter") {
      targetCtx.globalCompositeOperation = "source-over";
      targetCtx.strokeStyle = state.color;
      targetCtx.fillStyle = state.color;
      targetCtx.globalAlpha = Math.min(0.32, state.opacity * 0.35);
      targetCtx.lineWidth = Math.max(state.size * 2.2, 12);
    } else {
      targetCtx.globalCompositeOperation = "source-over";
      targetCtx.strokeStyle = state.color;
      targetCtx.fillStyle = state.color;
      targetCtx.globalAlpha = state.opacity;
      targetCtx.lineWidth = state.size;
    }
  }

  function drawSmoothPath(targetCtx, points, tool) {
    if (points.length === 0) return;
    targetCtx.save();
    configureStroke(targetCtx, tool);

    if (points.length === 1) {
      const p = points[0];
      const r = targetCtx.lineWidth / 2;
      targetCtx.beginPath();
      targetCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.restore();
      return;
    }

    targetCtx.beginPath();
    targetCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length - 1; i++) {
      const midX = (points[i].x + points[i + 1].x) / 2;
      const midY = (points[i].y + points[i + 1].y) / 2;
      targetCtx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
    }
    const last = points[points.length - 1];
    targetCtx.lineTo(last.x, last.y);
    targetCtx.stroke();
    targetCtx.restore();
  }

  function computeShapeBounds(x1, y1, x2, y2, constrain) {
    let dx = x2 - x1;
    let dy = y2 - y1;
    if (constrain) {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -side : side;
      dy = dy < 0 ? -side : side;
    }
    return { x1, y1, x2: x1 + dx, y2: y1 + dy };
  }

  function drawShape(targetCtx, tool, x1, y1, x2, y2, constrain) {
    targetCtx.save();
    configureStroke(targetCtx, tool);
    targetCtx.beginPath();

    if (tool === "line") {
      let lx = x2;
      let ly = y2;
      if (constrain) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(dx, dy);
        lx = x1 + Math.cos(angle) * len;
        ly = y1 + Math.sin(angle) * len;
      }
      targetCtx.moveTo(x1, y1);
      targetCtx.lineTo(lx, ly);
      targetCtx.stroke();
    } else if (tool === "rect") {
      const b = computeShapeBounds(x1, y1, x2, y2, constrain);
      targetCtx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
    } else if (tool === "ellipse") {
      const b = computeShapeBounds(x1, y1, x2, y2, constrain);
      const cx = (b.x1 + b.x2) / 2;
      const cy = (b.y1 + b.y2) / 2;
      const rx = Math.abs(b.x2 - b.x1) / 2;
      const ry = Math.abs(b.y2 - b.y1) / 2;
      targetCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      targetCtx.stroke();
    }

    targetCtx.restore();
  }

  // --- Flood fill (scanline-friendly iterative stack) ---
  function floodFill(cssX, cssY) {
    const w = drawCanvas.width;
    const h = drawCanvas.height;
    const startX = Math.floor(cssX * state.dpr);
    const startY = Math.floor(cssY * state.dpr);
    if (startX < 0 || startX >= w || startY < 0 || startY >= h) return;

    const fillRgb = hexToRgb(state.color);
    if (!fillRgb) return;
    const fillA = Math.round(state.opacity * 255);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const idx = (startY * w + startX) * 4;
    const tr = data[idx];
    const tg = data[idx + 1];
    const tb = data[idx + 2];
    const ta = data[idx + 3];

    if (tr === fillRgb.r && tg === fillRgb.g && tb === fillRgb.b && ta === fillA) {
      return;
    }

    const tolerance = 32;
    const matches = (i) => {
      return (
        Math.abs(data[i] - tr) <= tolerance &&
        Math.abs(data[i + 1] - tg) <= tolerance &&
        Math.abs(data[i + 2] - tb) <= tolerance &&
        Math.abs(data[i + 3] - ta) <= tolerance
      );
    };

    const visited = new Uint8Array(w * h);
    const stack = [startX + startY * w];
    visited[startX + startY * w] = 1;

    while (stack.length > 0) {
      const pos = stack.pop();
      const px = pos % w;
      const py = (pos - px) / w;
      const i = pos * 4;

      data[i] = fillRgb.r;
      data[i + 1] = fillRgb.g;
      data[i + 2] = fillRgb.b;
      data[i + 3] = fillA;

      if (px > 0 && !visited[pos - 1] && matches((pos - 1) * 4)) {
        visited[pos - 1] = 1;
        stack.push(pos - 1);
      }
      if (px < w - 1 && !visited[pos + 1] && matches((pos + 1) * 4)) {
        visited[pos + 1] = 1;
        stack.push(pos + 1);
      }
      if (py > 0 && !visited[pos - w] && matches((pos - w) * 4)) {
        visited[pos - w] = 1;
        stack.push(pos - w);
      }
      if (py < h - 1 && !visited[pos + w] && matches((pos + w) * 4)) {
        visited[pos + w] = 1;
        stack.push(pos + w);
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  // --- Eyedropper ---
  function pickColorAt(cssX, cssY) {
    const px = Math.max(0, Math.min(drawCanvas.width - 1, Math.floor(cssX * state.dpr)));
    const py = Math.max(0, Math.min(drawCanvas.height - 1, Math.floor(cssY * state.dpr)));
    const data = ctx.getImageData(px, py, 1, 1).data;
    if (data[3] < 20) {
      setColor(state.paperColor);
    } else {
      setColor(rgbToHex(data[0], data[1], data[2]));
    }
    showToast(`Picked ${state.color.toUpperCase()}`);
    setTool("brush");
  }

  // --- Pointer handling ---
  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (!paperPopover.hidden) {
      paperPopover.hidden = true;
      paperBtn.setAttribute("aria-expanded", "false");
      return;
    }

    const pos = getPointerPos(e);

    if (state.tool === "eyedropper") {
      pickColorAt(pos.x, pos.y);
      return;
    }

    if (state.tool === "fill") {
      pushUndo();
      floodFill(pos.x, pos.y);
      scheduleSave();
      return;
    }

    const isShape = state.tool === "line" || state.tool === "rect" || state.tool === "ellipse";
    if (!isShape) {
      pushUndo();
    }

    state.drawing = true;
    state.pointerId = e.pointerId;
    state.startX = pos.x;
    state.startY = pos.y;
    state.shiftKey = e.shiftKey;
    state.points = [pos];

    stage.setPointerCapture(e.pointerId);

    if (state.tool === "brush" || state.tool === "highlighter") {
      pCtx.clearRect(0, 0, state.width, state.height);
      drawSmoothPath(pCtx, state.points, state.tool);
    } else if (state.tool === "eraser") {
      drawSmoothPath(ctx, state.points, "eraser");
    }
  }

  function onPointerMove(e) {
    const pos = getPointerPos(e);

    // Update custom brush cursor
    if (
      e.pointerType !== "touch" &&
      (state.tool === "brush" || state.tool === "highlighter" || state.tool === "eraser")
    ) {
      brushCursor.style.left = `${e.clientX}px`;
      brushCursor.style.top = `${e.clientY}px`;
      brushCursor.classList.add("visible");
    }

    if (!state.drawing || e.pointerId !== state.pointerId) return;
    state.shiftKey = e.shiftKey;

    if (state.tool === "brush" || state.tool === "highlighter") {
      state.points.push(pos);
      pCtx.clearRect(0, 0, state.width, state.height);
      drawSmoothPath(pCtx, state.points, state.tool);
    } else if (state.tool === "eraser") {
      const last = state.points[state.points.length - 1];
      state.points.push(pos);
      drawSmoothPath(ctx, [last, pos], "eraser");
    } else if (state.tool === "line" || state.tool === "rect" || state.tool === "ellipse") {
      pCtx.clearRect(0, 0, state.width, state.height);
      drawShape(pCtx, state.tool, state.startX, state.startY, pos.x, pos.y, e.shiftKey);
    }
  }

  function onPointerUp(e) {
    if (!state.drawing || e.pointerId !== state.pointerId) return;
    const pos = getPointerPos(e);

    if (state.tool === "brush" || state.tool === "highlighter") {
      pCtx.clearRect(0, 0, state.width, state.height);
      drawSmoothPath(ctx, state.points, state.tool);
      scheduleSave();
    } else if (state.tool === "line" || state.tool === "rect" || state.tool === "ellipse") {
      pCtx.clearRect(0, 0, state.width, state.height);
      const dist = Math.hypot(pos.x - state.startX, pos.y - state.startY);
      if (dist >= 1) {
        pushUndo();
        drawShape(ctx, state.tool, state.startX, state.startY, pos.x, pos.y, e.shiftKey || state.shiftKey);
        scheduleSave();
      }
    } else if (state.tool === "eraser") {
      scheduleSave();
    }

    state.drawing = false;
    state.pointerId = null;
    state.points = [];
    if (stage.hasPointerCapture(e.pointerId)) {
      stage.releasePointerCapture(e.pointerId);
    }
  }

  function onPointerLeave() {
    brushCursor.classList.remove("visible");
  }

  // --- Actions ---
  function clearCanvas() {
    pushUndo();
    ctx.clearRect(0, 0, state.width, state.height);
    pCtx.clearRect(0, 0, state.width, state.height);
    scheduleSave();
    showToast("Canvas cleared — Ctrl+Z to undo");
  }

  function exportPng() {
    const out = document.createElement("canvas");
    out.width = drawCanvas.width;
    out.height = drawCanvas.height;
    const oCtx = out.getContext("2d");

    // Solid paper background
    oCtx.fillStyle = state.paperColor;
    oCtx.fillRect(0, 0, out.width, out.height);

    // Optional pattern matching viewport scale
    if (state.pattern !== "none") {
      const dark = isDarkColor(state.paperColor);
      oCtx.save();
      oCtx.scale(state.dpr, state.dpr);
      if (state.pattern === "dots") {
        oCtx.fillStyle = dark ? "rgba(255,255,255,0.18)" : "rgba(20,24,38,0.16)";
        for (let y = 12; y < state.height; y += 24) {
          for (let x = 12; x < state.width; x += 24) {
            oCtx.beginPath();
            oCtx.arc(x, y, 1.15, 0, Math.PI * 2);
            oCtx.fill();
          }
        }
      } else if (state.pattern === "grid") {
        oCtx.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(20,24,38,0.08)";
        oCtx.lineWidth = 1;
        for (let x = 0; x < state.width; x += 28) {
          oCtx.beginPath();
          oCtx.moveTo(x + 0.5, 0);
          oCtx.lineTo(x + 0.5, state.height);
          oCtx.stroke();
        }
        for (let y = 0; y < state.height; y += 28) {
          oCtx.beginPath();
          oCtx.moveTo(0, y + 0.5);
          oCtx.lineTo(state.width, y + 0.5);
          oCtx.stroke();
        }
      }
      oCtx.restore();
    }

    // Drawing layer
    oCtx.drawImage(drawCanvas, 0, 0);

    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    link.download = `sketch-${stamp}.png`;
    link.href = out.toDataURL("image/png");
    link.click();
    showToast("Saved PNG");
  }

  // --- Wire up events ---
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerUp);
  stage.addEventListener("pointerleave", onPointerLeave);

  toolButtons.forEach((btn) => {
    btn.addEventListener("click", () => setTool(btn.dataset.tool));
  });

  colorSwatches.forEach((swatch) => {
    swatch.addEventListener("click", () => {
      setColor(swatch.dataset.color);
      if (state.tool === "eraser") setTool("brush");
    });
  });

  customColor.addEventListener("input", (e) => {
    setColor(e.target.value);
    if (state.tool === "eraser") setTool("brush");
  });

  sizeSlider.addEventListener("input", (e) => {
    state.size = Number(e.target.value);
    updateSizePreview();
  });

  opacitySlider.addEventListener("input", (e) => {
    state.opacity = Number(e.target.value) / 100;
    updateSizePreview();
  });

  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  clearBtn.addEventListener("click", clearCanvas);
  saveBtn.addEventListener("click", exportPng);

  paperBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = paperPopover.hidden;
    paperPopover.hidden = !opening;
    paperBtn.setAttribute("aria-expanded", String(opening));
  });

  paperPopover.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => {
    if (!paperPopover.hidden) {
      paperPopover.hidden = true;
      paperBtn.setAttribute("aria-expanded", "false");
    }
  });

  paperSwatches.forEach((swatch) => {
    swatch.addEventListener("click", () => applyPaperColor(swatch.dataset.bg));
  });

  patternButtons.forEach((btn) => {
    btn.addEventListener("click", () => applyPattern(btn.dataset.pattern));
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = e.target.tagName;
    if (tag === "INPUT" && e.target.type !== "range" && e.target.type !== "color") return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && key === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && key === "s") {
      e.preventDefault();
      exportPng();
      return;
    }
    if (mod) return;

    const toolMap = {
      b: "brush",
      h: "highlighter",
      e: "eraser",
      g: "fill",
      l: "line",
      r: "rect",
      o: "ellipse",
      i: "eyedropper",
    };

    if (toolMap[key]) {
      setTool(toolMap[key]);
    } else if (e.key === "[") {
      state.size = Math.max(1, state.size - 2);
      sizeSlider.value = String(state.size);
      updateSizePreview();
    } else if (e.key === "]") {
      state.size = Math.min(64, state.size + 2);
      sizeSlider.value = String(state.size);
      updateSizePreview();
    }
  });

  // Resize listener (debounced gently)
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => resizeCanvas(), 80);
  });

  // Allow drag-and-drop image import onto the canvas
  stage.addEventListener("dragover", (e) => e.preventDefault());
  stage.addEventListener("drop", (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        pushUndo();
        const scale = Math.min(
          1,
          (state.width * 0.85) / img.width,
          (state.height * 0.85) / img.height
        );
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (state.width - w) / 2, (state.height - h) / 2, w, h);
        scheduleSave();
        showToast("Image placed on canvas");
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });

  // Initialize
  const savedImage = loadSaved();
  setColor(state.color);
  updateSizePreview();
  updateHistoryButtons();
  resizeCanvas(savedImage);
})();
