(function () {
  const BENCH = window.BENCHMARK_DATA;
  const SKY = window.SKY130_DATA;
  const CODE_FILES = window.SOURCE_CODE_DATA;

  const state = {
    view: "home",
    tab: "benchmarks",
    seed: "all",
    tryLimit: 200,
    playing: false,
    playTimer: null,
    activeCodeIdx: 0,
    inspected: null,
    paretoHitTargets: [],
    skyHitTargets: [],
    pgX: [...BENCH.algorithms.ACL_BO.runs[1].best.x],
    storyScene: 2,
    storyEval: 86,
    storySeed: "20",
    storyCompare: true,
    storyPlaying: false,
    storyPlayTimer: null,
    storyScrollLockUntil: 0,
  };

  // ---------------- TOAST HELPER ----------------
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 2000);
  }

  // ---------------- NAVIGATION ----------------
  window.goHome = function () {
    stopPlay();
    state.view = "home";
    document.getElementById("home-view").classList.remove("hidden");
    document.getElementById("explore-view").classList.add("hidden");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  window.openExplore = function (tab) {
    state.view = "explore";
    document.getElementById("home-view").classList.add("hidden");
    document.getElementById("explore-view").classList.remove("hidden");
    switchTab(tab || "benchmarks");
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  window.switchTab = function (tab) {
    if (tab !== "benchmarks") stopPlay();
    if (tab !== "story") stopScrollyPlay();
    state.tab = tab;
    document.querySelectorAll(".seg-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    document.getElementById("tab-" + tab).classList.remove("hidden");

    const seedSel = document.getElementById("seed-select");
    seedSel.classList.toggle("hidden", tab !== "benchmarks");

    requestAnimationFrame(() => {
      if (tab === "story") {
        activateScrollyStep(state.storyScene, false);
      } else if (tab === "benchmarks") {
        drawConvergence();
        drawPareto();
      } else if (tab === "library") {
        drawSkyScatter();
      }
    });
  };

  window.scrollToId = function (id) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  window.openCodeFile = function (filename) {
    const idx = CODE_FILES.findIndex((f) => f.filename === filename);
    if (idx >= 0) state.activeCodeIdx = idx;
    openExplore("code");
    renderCodeExplorer();
    setTimeout(() => {
      const el = document.getElementById("code-tabs");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  // ---------------- INSPECTOR DRAWER ----------------
  window.toggleDrawer = function (open) {
    document.getElementById("inspector-drawer").classList.toggle("open", open);
    document.getElementById("drawer-backdrop").classList.toggle("open", open);
  };

  function inspectDesign(item, openDrawer = true) {
    state.inspected = item;
    document.getElementById("ins-title").textContent = item.title;
    const subEl = document.getElementById("ins-sub");
    subEl.textContent = item.subtitle;
    subEl.style.color = item.feasible ? "var(--good)" : "var(--bad)";

    document.getElementById("ins-power").textContent = item.p.toFixed(item.isSky ? 4 : 3) + " mW";
    document.getElementById("ins-gain").textContent = item.g.toFixed(2) + " dB";
    document.getElementById("ins-pm").textContent = item.pm.toFixed(2) + "°";
    document.getElementById("ins-gbw").textContent = item.gbw.toFixed(2) + " MHz";

    const names = item.isSky ? SKY.paramNames : BENCH.mockParamNames;
    const units = item.isSky ? SKY.paramUnits : BENCH.mockParamUnits;
    const bounds = item.isSky ? SKY.bounds : BENCH.mockBounds;

    document.getElementById("ins-knob-label").textContent = item.isSky
      ? "8 PHYSICAL SKY130 KNOBS (SPICE_ENGINE.PY)"
      : "8 TUNED KNOBS (BENCHMARK MODEL)";

    const barsHtml = item.x
      .map((val, i) => {
        const [lo, hi] = bounds[i];
        const pct = Math.max(5, Math.min(100, ((val - lo) / (hi - lo)) * 100));
        return `
          <div class="p-row">
            <span class="p-name">${names[i]}</span>
            <div class="p-track"><div class="p-fill" style="width:${pct.toFixed(1)}%"></div></div>
            <span class="p-val">${Number(val).toFixed(val < 3 ? 2 : 1)} ${units[i]}</span>
          </div>`;
      })
      .join("");
    document.getElementById("ins-bars").innerHTML = barsHtml;

    const simBtn = document.getElementById("ins-sim-btn");
    simBtn.classList.toggle("hidden", !!item.isSky);

    if (openDrawer) toggleDrawer(true);
  }

  window.inspectDefaultWinner = function () {
    const bd = BENCH.algorithms.ACL_BO.runs[1].best;
    inspectDesign({
      title: `Seed 20 · Try #${bd.run}`,
      subtitle: "ACL-BO lowest-power winner · PASS",
      p: bd.p,
      g: bd.g,
      pm: bd.pm,
      gbw: bd.gbw,
      feasible: true,
      x: bd.x,
      isSky: false,
    });
  };

  window.copyInspectedVector = function () {
    if (!state.inspected) return;
    const txt = "[" + state.inspected.x.map((v) => Number(v).toFixed(4)).join(", ") + "]";
    navigator.clipboard?.writeText(txt).then(() => showToast("8-Param Vector copied!"));
  };

  window.sendInspectedToPlayground = function () {
    if (!state.inspected || state.inspected.isSky) return;
    state.pgX = [...state.inspected.x];
    toggleDrawer(false);
    openExplore("code");
    renderPlayground();
    showToast("Loaded circuit into Live 8-Knob Playground!");
  };

  // ---------------- BENCHMARK SEED & SCRUBBER ----------------
  window.onSeedChange = function (val) {
    state.seed = val;
    updateBenchmarkKPIs();
    drawConvergence();
    drawPareto();
  };

  window.onTryScrub = function (val) {
    state.tryLimit = Number(val);
    document.getElementById("try-readout").textContent = `Try ${state.tryLimit} / 200`;
    drawConvergence();
  };

  function stopPlay() {
    state.playing = false;
    clearInterval(state.playTimer);
    const btn = document.getElementById("play-btn");
    if (btn) btn.innerHTML = "&#9654; Play Race";
  }

  window.togglePlay = function () {
    if (state.playing) {
      stopPlay();
      return;
    }
    if (state.tryLimit >= 200) state.tryLimit = 1;
    state.playing = true;
    document.getElementById("play-btn").innerHTML = "&#10074;&#10074; Pause";
    state.playTimer = setInterval(() => {
      state.tryLimit += 2;
      if (state.tryLimit >= 200) {
        state.tryLimit = 200;
        stopPlay();
      }
      document.getElementById("try-slider").value = state.tryLimit;
      document.getElementById("try-readout").textContent = `Try ${state.tryLimit} / 200`;
      drawConvergence();
    }, 35);
  };

  function getSeedIdx() {
    return state.seed === "all" ? -1 : BENCH.seeds.indexOf(Number(state.seed));
  }

  function updateBenchmarkKPIs() {
    const idx = getSeedIdx();
    const aclM = BENCH.algorithms.ACL_BO.metrics;
    const deM = BENCH.algorithms.Differential_Evolution.metrics;
    const rsM = BENCH.algorithms.Random_Search.metrics;

    if (idx === -1) {
      document.getElementById("kpi-best-label").textContent = "ACL-BO BEST CIRCUIT · SEED 20";
      document.getElementById("kpi-best-val").textContent = aclM.M2_best_single_power_mw.toFixed(3);
      const pctVsRs = ((1 - aclM.M2_lowest_power_mw / rsM.M2_lowest_power_mw) * 100).toFixed(1);
      const pctVsDe = ((1 - aclM.M2_lowest_power_mw / deM.M2_lowest_power_mw) * 100).toFixed(1);
      document.getElementById("kpi-best-badge").textContent = `-${pctVsRs}% vs Random`;
      document.getElementById("kpi-best-foot").innerHTML =
        `Average best <strong>${aclM.M2_lowest_power_mw.toFixed(3)} mW</strong> &middot; ${pctVsDe}% lower than Diff Evolution`;
      document.getElementById("kpi-hits-label").textContent = "AVG WORKING HITS OUT OF 200 TRIES";
      setHitBars(19.4, 17.0, 6.8, 22);
      document.getElementById("conv-subtitle").textContent =
        "Average best valid power ± 1 SD across 5 random seeds · Drag slider or press Play";
    } else {
      const s = BENCH.seeds[idx];
      const aclR = BENCH.algorithms.ACL_BO.runs[idx];
      const deR = BENCH.algorithms.Differential_Evolution.runs[idx];
      const rsR = BENCH.algorithms.Random_Search.runs[idx];
      const pct = ((1 - aclR.best.p / rsR.best.p) * 100).toFixed(1);
      document.getElementById("kpi-best-label").textContent = `ACL-BO BEST · SEED ${s} (TRY #${aclR.best.run})`;
      document.getElementById("kpi-best-val").textContent = aclR.best.p.toFixed(3);
      document.getElementById("kpi-best-badge").textContent = `-${pct}% vs Random`;
      document.getElementById("kpi-best-foot").innerHTML =
        `Gain <strong>${aclR.best.g} dB</strong> &middot; PM <strong>${aclR.best.pm}&deg;</strong> &middot; GBW <strong>${aclR.best.gbw} MHz</strong>`;
      document.getElementById("kpi-hits-label").textContent = `WORKING HITS IN SEED ${s} (OUT OF 200)`;
      const maxH = Math.max(deR.feasibleCount, aclR.feasibleCount, rsR.feasibleCount, 10);
      setHitBars(deR.feasibleCount, aclR.feasibleCount, rsR.feasibleCount, maxH);
      document.getElementById("conv-subtitle").textContent =
        `Single-seed trace (Seed ${s}) · ACL-BO first valid at Try #${aclR.firstFeasible}`;
    }
  }

  function setHitBars(de, acl, rs, maxVal) {
    document.getElementById("bar-de").style.width = Math.min(100, (de / maxVal) * 100) + "%";
    document.getElementById("bar-acl").style.width = Math.min(100, (acl / maxVal) * 100) + "%";
    document.getElementById("bar-rs").style.width = Math.min(100, (rs / maxVal) * 100) + "%";
    document.getElementById("val-de").textContent = Number(de).toFixed(de % 1 ? 1 : 0);
    document.getElementById("val-acl").textContent = Number(acl).toFixed(acl % 1 ? 1 : 0);
    document.getElementById("val-rs").textContent = Number(rs).toFixed(rs % 1 ? 1 : 0);
  }

  // ---------------- HIDPI CANVAS HELPER ----------------
  function setupCanvas(id, height) {
    const canvas = document.getElementById(id);
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    canvas.style.height = height + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { canvas, ctx, w, h: height };
  }

  // ---------------- CHART 1: CONVERGENCE CURVE ----------------
  function drawConvergence(hoverTry = null) {
    const { ctx, w, h } = setupCanvas("conv-canvas", 270);
    const pad = { l: 54, r: 22, t: 18, b: 36 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;

    ctx.fillStyle = "#162542";
    ctx.fillRect(0, 0, w, h);

    const yMin = 0.58;
    const yMax = 1.02;
    const xMap = (t) => pad.l + ((t - 1) / 199) * pw;
    const yMap = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * ph;

    // Horizontal grid
    ctx.strokeStyle = "#273B60";
    ctx.lineWidth = 1;
    ctx.font = "11px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#8C9AB5";
    ctx.textAlign = "right";
    [0.6, 0.7, 0.8, 0.9, 1.0].forEach((yv) => {
      const y = yMap(yv);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(yv.toFixed(1) + " mW", pad.l - 8, y + 4);
    });

    // X ticks
    ctx.textAlign = "center";
    [1, 20, 50, 100, 150, 200].forEach((xv) => {
      ctx.fillText(String(xv), xMap(xv), h - 12);
    });

    // Try 20 divider
    const x20 = xMap(20);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(176, 184, 201, 0.45)";
    ctx.beginPath();
    ctx.moveTo(x20, pad.t);
    ctx.lineTo(x20, h - pad.b);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#B0B8C9";
    ctx.textAlign = "left";
    ctx.font = "11px 'Inter', sans-serif";
    ctx.fillText("AI GP starts (Try 20)", x20 + 6, h - pad.b - 8);

    const idx = getSeedIdx();
    const limit = state.tryLimit;
    const series = [
      { key: "Random_Search", color: "#6F7F9E", dash: [6, 4], width: 1.8 },
      { key: "Differential_Evolution", color: "#E6E6E4", dash: [8, 3, 2, 3], width: 2.0 },
      { key: "ACL_BO", color: "#FCA311", dash: [], width: 2.8 },
    ];

    series.forEach((s) => {
      const algo = BENCH.algorithms[s.key];
      const vals = idx === -1 ? algo.meanBsf : algo.runs[idx].bsf;
      const stds = idx === -1 ? algo.stdBsf : null;

      if (stds) {
        ctx.beginPath();
        for (let i = 0; i < limit; i++) {
          const x = xMap(i + 1);
          const y = yMap(Math.min(yMax, vals[i] + stds[i]));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let i = limit - 1; i >= 0; i--) {
          const x = xMap(i + 1);
          const y = yMap(Math.max(yMin, vals[i] - stds[i]));
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = s.key === "ACL_BO" ? "rgba(252,163,17,0.16)" : "rgba(230,230,228,0.08)";
        ctx.fill();
      }

      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.setLineDash(s.dash);
      ctx.beginPath();
      for (let i = 0; i < limit; i++) {
        const x = xMap(i + 1);
        const y = yMap(vals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // End dot
      const lastX = xMap(limit);
      const lastY = yMap(vals[limit - 1]);
      ctx.beginPath();
      ctx.arc(lastX, lastY, s.key === "ACL_BO" ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
    });

    // Hover crosshair
    if (hoverTry !== null && hoverTry >= 1 && hoverTry <= limit) {
      const hx = xMap(hoverTry);
      ctx.save();
      ctx.strokeStyle = "rgba(252,163,17,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, pad.t);
      ctx.lineTo(hx, h - pad.b);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------------- CHART 2: PARETO SCATTER ----------------
  function drawPareto() {
    const { ctx, w, h } = setupCanvas("pareto-canvas", 270);
    const pad = { l: 48, r: 18, t: 16, b: 36 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;

    ctx.fillStyle = "#162542";
    ctx.fillRect(0, 0, w, h);

    const xMin = 0.56, xMax = 1.12;
    const yMin = 48, yMax = 94;
    const xMap = (v) => pad.l + ((v - xMin) / (xMax - xMin)) * pw;
    const yMap = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * ph;

    // Grid
    ctx.strokeStyle = "#273B60";
    ctx.lineWidth = 1;
    ctx.font = "11px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#8C9AB5";
    ctx.textAlign = "right";
    [50, 60, 70, 80, 90].forEach((yv) => {
      const y = yMap(yv);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(yv + " dB", pad.l - 6, y + 4);
    });

    ctx.textAlign = "center";
    [0.6, 0.7, 0.8, 0.9, 1.0, 1.1].forEach((xv) => {
      ctx.fillText(xv.toFixed(1), xMap(xv), h - 12);
    });

    // Spec boundary lines
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "rgba(252,163,17,0.45)";
    ctx.beginPath();
    ctx.moveTo(xMap(1.0), pad.t);
    ctx.lineTo(xMap(1.0), h - pad.b);
    ctx.moveTo(pad.l, yMap(60));
    ctx.lineTo(w - pad.r, yMap(60));
    ctx.stroke();
    ctx.restore();

    const idx = getSeedIdx();
    const seedIndices = idx === -1 ? [0, 1, 2, 3, 4] : [idx];

    // Background infeasible sample
    ctx.fillStyle = "rgba(56, 82, 128, 0.55)";
    seedIndices.forEach((si) => {
      BENCH.algorithms.ACL_BO.runs[si].infeasibleSample.forEach((pt) => {
        if (pt.p >= xMin && pt.p <= xMax && pt.g >= yMin && pt.g <= yMax) {
          ctx.beginPath();
          ctx.arc(xMap(pt.p), yMap(pt.g), 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    });

    state.paretoHitTargets = [];
    const layers = [
      { key: "Random_Search", label: "Random Search", color: "#6F7F9E", r: 4.0 },
      { key: "Differential_Evolution", label: "Diff Evolution", color: "#E6E6E4", r: 4.3 },
      { key: "ACL_BO", label: "ACL-BO", color: "#FCA311", r: 5.2 },
    ];

    layers.forEach((layer) => {
      seedIndices.forEach((si) => {
        const s = BENCH.seeds[si];
        BENCH.algorithms[layer.key].runs[si].feasiblePoints.forEach((pt) => {
          const cx = xMap(pt.p);
          const cy = yMap(pt.g);
          ctx.beginPath();
          ctx.arc(cx, cy, layer.r, 0, Math.PI * 2);
          ctx.fillStyle = layer.color;
          ctx.fill();
          ctx.strokeStyle = "#0C1526";
          ctx.lineWidth = 1;
          ctx.stroke();
          state.paretoHitTargets.push({
            cx,
            cy,
            r: layer.r + 4,
            algo: layer.label,
            seed: s,
            pt,
          });
        });
      });
    });
  }

  // ---------------- CHART 3: SKY130 6K SCATTER ----------------
  window.drawSkyScatter = function () {
    const { ctx, w, h } = setupCanvas("sky-canvas", 280);
    const yKey = document.getElementById("sky-yaxis").value;
    const pad = { l: 54, r: 22, t: 18, b: 36 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;

    ctx.fillStyle = "#162542";
    ctx.fillRect(0, 0, w, h);

    const cfg = {
      g: { min: 20, max: 85, spec: 60, unit: " dB" },
      pm: { min: 10, max: 95, spec: 60, unit: "°" },
      gbw: { min: 0, max: 140, spec: 50, unit: " MHz" },
    }[yKey];

    const xMin = 0.2, xMax = 2.0;
    const xMap = (v) => pad.l + ((v - xMin) / (xMax - xMin)) * pw;
    const yMap = (v) => pad.t + ((cfg.max - v) / (cfg.max - cfg.min)) * ph;

    // Grid
    ctx.strokeStyle = "#273B60";
    ctx.lineWidth = 1;
    ctx.font = "11px 'JetBrains Mono', monospace";
    ctx.fillStyle = "#8C9AB5";
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const yv = cfg.min + (i / 4) * (cfg.max - cfg.min);
      const y = yMap(yv);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(w - pad.r, y);
      ctx.stroke();
      ctx.fillText(Math.round(yv) + cfg.unit, pad.l - 7, y + 4);
    }
    ctx.textAlign = "center";
    [0.4, 0.8, 1.0, 1.4, 1.8].forEach((xv) => {
      ctx.fillText(xv.toFixed(1) + " mW", xMap(xv), h - 12);
    });

    // Spec region box
    ctx.save();
    ctx.fillStyle = "rgba(52, 211, 153, 0.06)";
    ctx.fillRect(pad.l, pad.t, xMap(1.0) - pad.l, yMap(cfg.spec) - pad.t);
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
    ctx.beginPath();
    ctx.moveTo(xMap(1.0), pad.t);
    ctx.lineTo(xMap(1.0), h - pad.b);
    ctx.moveTo(pad.l, yMap(cfg.spec));
    ctx.lineTo(w - pad.r, yMap(cfg.spec));
    ctx.stroke();
    ctx.restore();

    // Infeasible cloud
    ctx.fillStyle = "rgba(67, 94, 140, 0.45)";
    SKY.infeasibleSample.forEach((pt) => {
      const yv = pt[yKey];
      if (pt.p >= xMin && pt.p <= xMax && yv >= cfg.min && yv <= cfg.max) {
        ctx.beginPath();
        ctx.arc(xMap(pt.p), yMap(yv), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // All 148 real feasible SKY130 points
    state.skyHitTargets = [];
    SKY.feasibleDesigns.forEach((pt) => {
      const yv = pt[yKey];
      if (pt.p >= xMin && pt.p <= xMax && yv >= cfg.min && yv <= cfg.max) {
        const cx = xMap(pt.p);
        const cy = yMap(yv);
        ctx.beginPath();
        ctx.arc(cx, cy, 4.6, 0, Math.PI * 2);
        ctx.fillStyle = "#FCA311";
        ctx.fill();
        ctx.strokeStyle = "#0C1526";
        ctx.lineWidth = 0.9;
        ctx.stroke();
        state.skyHitTargets.push({ cx, cy, r: 8, pt });
      }
    });
  };

  // ---------------- CANVAS INTERACTIONS (HOVER + CLICK) ----------------
  function attachCanvasEvents() {
    const convC = document.getElementById("conv-canvas");
    const convTip = document.getElementById("conv-tooltip");
    convC.addEventListener("mousemove", (e) => {
      const rect = convC.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const pw = rect.width - 54 - 22;
      const t = Math.round(1 + ((mx - 54) / pw) * 199);
      if (t < 1 || t > state.tryLimit) {
        convTip.classList.add("hidden");
        drawConvergence();
        return;
      }
      drawConvergence(t);
      const idx = getSeedIdx();
      const getVal = (k) =>
        idx === -1 ? BENCH.algorithms[k].meanBsf[t - 1] : BENCH.algorithms[k].runs[idx].bsf[t - 1];
      convTip.innerHTML =
        `<div style="font-family:var(--font-mono);color:var(--accent);font-weight:700;margin-bottom:3px;">Try #${t}</div>` +
        `<div>ACL-BO: <strong>${getVal("ACL_BO").toFixed(3)} mW</strong></div>` +
        `<div>Diff Evol: ${getVal("Differential_Evolution").toFixed(3)} mW</div>` +
        `<div>Random: ${getVal("Random_Search").toFixed(3)} mW</div>`;
      convTip.style.left = Math.min(rect.width - 175, Math.max(10, mx + 14)) + "px";
      convTip.style.top = "14px";
      convTip.classList.remove("hidden");
    });
    convC.addEventListener("mouseleave", () => {
      convTip.classList.add("hidden");
      drawConvergence();
    });

    function bindScatter(canvasId, tipId, getTargets, onPick) {
      const c = document.getElementById(canvasId);
      const tip = document.getElementById(tipId);
      function findHit(e) {
        const rect = c.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        let best = null, bestD = Infinity;
        for (const t of getTargets()) {
          const d = Math.hypot(mx - t.cx, my - t.cy);
          if (d <= t.r + 3 && d < bestD) {
            best = t;
            bestD = d;
          }
        }
        return { best, mx, my, rect };
      }
      c.addEventListener("mousemove", (e) => {
        const { best, mx, my, rect } = findHit(e);
        if (!best) {
          tip.classList.add("hidden");
          c.style.cursor = "crosshair";
          return;
        }
        c.style.cursor = "pointer";
        const pt = best.pt;
        tip.innerHTML =
          `<div style="color:var(--accent);font-weight:700;">${best.algo ? best.algo + " · Seed " + best.seed + " (#" + pt.run + ")" : "SKY130 #" + pt.id}</div>` +
          `<div>Power: <strong>${pt.p} mW</strong> &middot; Gain: ${pt.g} dB</div>` +
          `<div>PM: ${pt.pm}&deg; &middot; GBW: ${pt.gbw} MHz</div>` +
          `<div style="color:var(--good);font-size:11px;margin-top:2px;">Click to inspect 8 knobs</div>`;
        tip.style.left = Math.min(rect.width - 210, Math.max(10, mx + 12)) + "px";
        tip.style.top = Math.max(8, my - 56) + "px";
        tip.classList.remove("hidden");
      });
      c.addEventListener("mouseleave", () => tip.classList.add("hidden"));
      c.addEventListener("click", (e) => {
        const { best } = findHit(e);
        if (best) onPick(best);
      });
    }

    bindScatter(
      "pareto-canvas",
      "pareto-tooltip",
      () => state.paretoHitTargets,
      (hit) => {
        inspectDesign({
          title: `${hit.algo} · Seed ${hit.seed} (#${hit.pt.run})`,
          subtitle: "Feasible Benchmark Circuit · PASS",
          p: hit.pt.p,
          g: hit.pt.g,
          pm: hit.pt.pm,
          gbw: hit.pt.gbw,
          feasible: true,
          x: hit.pt.x,
          isSky: false,
        });
      }
    );

    bindScatter(
      "sky-canvas",
      "sky-tooltip",
      () => state.skyHitTargets,
      (hit) => {
        inspectDesign({
          title: `SKY130 Real SPICE #${hit.pt.id}`,
          subtitle: `${hit.pt.src} · Nominal tt (27°C, 1.8 V) · PASS`,
          p: hit.pt.p,
          g: hit.pt.g,
          pm: hit.pt.pm,
          gbw: hit.pt.gbw,
          feasible: true,
          x: hit.pt.x,
          isSky: true,
        });
      }
    );
  }

  // ---------------- TABLES & LISTS ----------------
  function renderStaticTables() {
    // Verified SKY130 Quick List (top 4 from good_designs.csv)
    const quick = document.getElementById("sky-quick-list");
    quick.innerHTML = SKY.goodDesigns
      .slice(0, 4)
      .map(
        (d, idx) => `
      <button class="sky-quick-row" onclick="inspectSkyGood(${idx})">
        <span class="sky-p">${d.p.toFixed(4)} mW</span>
        <span class="sky-m">${d.g.toFixed(1)} dB &middot; ${d.pm.toFixed(1)}&deg; &middot; ${d.gbw.toFixed(1)} MHz</span>
      </button>`
      )
      .join("");

    // M1-M4 Benchmark Table
    const rows = [
      { key: "Random_Search", name: "Random Search (LHS)", hl: false },
      { key: "Differential_Evolution", name: "Differential Evolution (GA)", hl: false },
      { key: "ACL_BO", name: "ACL-BO (Ours)", hl: true },
    ];
    document.getElementById("m14-tbody").innerHTML = rows
      .map((r) => {
        const m = BENCH.algorithms[r.key].metrics;
        const hits = ((m.M3_sample_yield_pct / 100) * 200).toFixed(1);
        return `
        <tr class="${r.hl ? "highlight" : ""}">
          <td class="txt" style="color:${r.hl ? "var(--accent)" : "var(--ink)"}">${r.name}</td>
          <td>${m.M1_runs_to_first_feasible} tries</td>
          <td style="font-weight:${r.hl ? 700 : 400}; color:${r.hl ? "var(--good)" : "var(--ink)"}">${m.M2_lowest_power_mw.toFixed(4)} mW</td>
          <td>${m.M2_best_single_power_mw.toFixed(3)} mW</td>
          <td>${m.M3_seed_success_pct.toFixed(0)}% (5/5)</td>
          <td>${hits} (${m.M3_sample_yield_pct}%)</td>
          <td>${m.M4_exec_time_sec} s</td>
        </tr>`;
      })
      .join("");
  }

  window.inspectSkyGood = function (idx) {
    const d = SKY.goodDesigns[idx];
    inspectDesign({
      title: `SKY130 Curated #${idx + 1}`,
      subtitle: "good_designs.csv · Real ngspice (tt, 27°C, 1.8 V) · PASS",
      p: d.p,
      g: d.g,
      pm: d.pm,
      gbw: d.gbw,
      feasible: true,
      x: d.x,
      isSky: true,
    });
  };

  window.renderSkyTable = function () {
    const src = document.getElementById("sky-source-filter").value;
    const sortKey = document.getElementById("sky-sort").value;
    const list = [...(src === "good" ? SKY.goodDesigns : SKY.feasibleDesigns)];
    list.sort((a, b) => (sortKey === "p" ? a.p - b.p : b[sortKey] - a[sortKey]));
    window._currentSkyRows = list;

    document.getElementById("sky-tbody").innerHTML = list
      .map(
        (d, idx) => `
      <tr class="clickable" onclick="inspectSkyTableRow(${idx})">
        <td>${idx + 1}</td>
        <td style="color:var(--accent);font-weight:700;">${d.p.toFixed(4)}</td>
        <td>${d.g.toFixed(2)}</td>
        <td>${d.pm.toFixed(2)}</td>
        <td>${d.gbw.toFixed(2)}</td>
        <td>${d.x[0].toFixed(2)}</td>
        <td>${d.x[4].toFixed(2)}</td>
        <td>${d.x[6].toFixed(2)}</td>
        <td>${d.x[7].toFixed(3)}</td>
      </tr>`
      )
      .join("");
  };

  window.inspectSkyTableRow = function (idx) {
    const d = window._currentSkyRows[idx];
    inspectDesign({
      title: `SKY130 Real SPICE #${d.id}`,
      subtitle: `${d.src} · Nominal tt (27°C, 1.8 V) · PASS`,
      p: d.p,
      g: d.g,
      pm: d.pm,
      gbw: d.gbw,
      feasible: true,
      x: d.x,
      isSky: true,
    });
  };

  // ---------------- LIVE 8-KNOB PLAYGROUND (EXACT mock_spice.py) ----------------
  function evalMockSpice(x) {
    const [w12, w34, w5, w6, w7, length, ibias, cc] = x;
    const gain_db = 42.0 + 14.0 * Math.log10(w12 * w6 * length + 1.0) - 4.0 * Math.log10(ibias);
    const gbw_mhz = 15.0 + 0.35 * ibias + 0.4 * w12 - 4.5 * cc;
    const pm_deg = 38.0 + 4.2 * cc + 0.18 * w6 - 0.25 * w12 - 4.0 * length;
    const power_mw = 0.08 + 0.0045 * ibias + 0.002 * (w5 + w7);
    const feasible = gain_db >= 60.0 && pm_deg >= 60.0 && gbw_mhz >= 50.0 && power_mw <= 1.0;
    return { gain_db, gbw_mhz, pm_deg, power_mw, feasible };
  }

  function updatePlaygroundReadout() {
    const r = evalMockSpice(state.pgX);
    const banner = document.getElementById("live-status-banner");
    banner.className = "live-spec-box " + (r.feasible ? "pass" : "fail");
    const verd = document.getElementById("pg-verdict");
    verd.textContent = r.feasible ? "PASS — ALL 4 SPECS MET" : "FAIL — CONSTRAINT VIOLATED";
    verd.style.color = r.feasible ? "var(--good)" : "var(--bad)";
    document.getElementById("pg-power-big").textContent = r.power_mw.toFixed(3) + " mW";

    const setMetric = (id, text, ok) => {
      const el = document.getElementById(id);
      el.textContent = text;
      el.style.color = ok ? "var(--good)" : "var(--bad)";
    };
    setMetric("pg-gain", r.gain_db.toFixed(2) + " dB", r.gain_db >= 60);
    setMetric("pg-gbw", r.gbw_mhz.toFixed(2) + " MHz", r.gbw_mhz >= 50);
    setMetric("pg-pm", r.pm_deg.toFixed(2) + "°", r.pm_deg >= 60);
    setMetric("pg-power", r.power_mw.toFixed(3) + " mW", r.power_mw <= 1.0);
  }

  function renderPlayground() {
    const names = BENCH.mockParamNames;
    const units = BENCH.mockParamUnits;
    const bounds = BENCH.mockBounds;
    document.getElementById("knob-sliders").innerHTML = names
      .map((n, i) => {
        const [lo, hi] = bounds[i];
        const step = hi <= 10 ? 0.05 : 0.5;
        return `
        <div class="knob-item">
          <div class="knob-head">
            <strong>${n}</strong>
            <span id="knob-val-${i}">${state.pgX[i].toFixed(hi <= 10 ? 2 : 1)} ${units[i]}</span>
          </div>
          <input type="range" min="${lo}" max="${hi}" step="${step}" value="${state.pgX[i]}" oninput="onKnobSlide(${i}, this.value)" />
        </div>`;
      })
      .join("");
    updatePlaygroundReadout();
  }

  window.onKnobSlide = function (i, val) {
    state.pgX[i] = Number(val);
    const hi = BENCH.mockBounds[i][1];
    document.getElementById("knob-val-" + i).textContent =
      state.pgX[i].toFixed(hi <= 10 ? 2 : 1) + " " + BENCH.mockParamUnits[i];
    updatePlaygroundReadout();
  };

  window.loadPlaygroundPreset = function (kind) {
    if (kind === "winner") {
      state.pgX = [...BENCH.algorithms.ACL_BO.runs[1].best.x];
    } else {
      state.pgX = BENCH.mockBounds.map(([lo, hi]) => lo + Math.random() * (hi - lo));
    }
    renderPlayground();
  };

  // ---------------- PVT 27-CORNER PREVIEW ----------------
  function renderPVTMatrix() {
    const corners = [
      { code: "tt", name: "Typical-Typical (tt)" },
      { code: "ss", name: "Slow-Slow (ss)" },
      { code: "ff", name: "Fast-Fast (ff)" },
    ];
    const temps = ["-40°C", "27°C", "125°C"];
    const vdds = ["1.62V", "1.80V", "1.98V"];
    document.getElementById("pvt-matrix").innerHTML = corners
      .map((c) => {
        const cells = [];
        temps.forEach((t) => {
          vdds.forEach((v) => {
            const isNom = c.code === "tt" && t === "27°C" && v === "1.80V";
            cells.push(`<div class="pvt-cell ${isNom ? "nominal" : ""}" title="${c.code} · ${t} · ${v}">${t}<br/>${v}</div>`);
          });
        });
        return `
        <div class="pvt-corner-box">
          <div style="font-size:11.5px;font-weight:700;color:${c.code === "tt" ? "var(--accent)" : "var(--ink-2)"};">${c.name}</div>
          <div class="pvt-dots">${cells.join("")}</div>
        </div>`;
      })
      .join("");
  }

  // ---------------- CODE EXPLORER ----------------
  function highlightPython(src) {
    const esc = src.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const kws = /\b(def|class|return|import|from|as|if|elif|else|for|in|while|try|except|raise|with|not|and|or|True|False|None|pass|lambda|global)\b/g;
    return esc
      .split("\n")
      .map((line, i) => {
        const num = `<span style="color:#465674;user-select:none;display:inline-block;width:36px;">${i + 1}</span>`;
        let comIdx = -1;
        let inStr = null;
        for (let j = 0; j < line.length; j++) {
          const ch = line[j];
          if ((ch === '"' || ch === "'") && line[j - 1] !== "\\") {
            inStr = inStr === ch ? null : inStr || ch;
          }
          if (ch === "#" && !inStr) {
            comIdx = j;
            break;
          }
        }
        let codePart = comIdx >= 0 ? line.slice(0, comIdx) : line;
        const comPart = comIdx >= 0 ? `<span class="tok-com">${line.slice(comIdx)}</span>` : "";
        codePart = codePart
          .replace(/(["'])(?:(?=(\\?))\2.)*?\1/g, '<span class="tok-str">$&</span>')
          .replace(kws, '<span class="tok-kw">$1</span>');
        return num + codePart + comPart;
      })
      .join("\n");
  }

  function renderCodeExplorer() {
    document.getElementById("code-tabs").innerHTML = CODE_FILES.map(
      (f, i) => `
      <button class="code-tab ${i === state.activeCodeIdx ? "active" : ""}" onclick="selectCodeTab(${i})">
        ${f.filename} <span style="opacity:0.6;">(${f.lines}L)</span>
      </button>`
    ).join("");

    const cur = CODE_FILES[state.activeCodeIdx];
    document.getElementById("code-explain").innerHTML =
      `<strong style="color:var(--accent);">${cur.title}:</strong> ${cur.explain}`;
    document.getElementById("code-viewer").innerHTML = highlightPython(cur.code);
  }

  window.selectCodeTab = function (i) {
    state.activeCodeIdx = i;
    renderCodeExplorer();
  };

  window.copyCurrentCode = function () {
    const cur = CODE_FILES[state.activeCodeIdx];
    navigator.clipboard?.writeText(cur.code).then(() => showToast(`Copied ${cur.filename}!`));
  };


  // ---------------- SCROLLYTELLING STORY ENGINE ----------------
  const SCENE_META = {
    1: {
      title: "Active Scene [Step 01]: The 0-in-3,000 SKY130 Wall",
      sub: "Broad random sampling (dataset.csv) vs. the narrow 2.47% feasible island in SkyWater 130nm",
    },
    2: {
      title: "Active Scene [Step 02]: ACL-BO Convergence vs. Baselines",
      sub: "Best valid power (mW) across 200 SPICE evaluations · Scrub or press Play to watch the race live",
    },
    3: {
      title: "Active Scene [Step 03]: Pareto Tradeoffs & 6K SPICE Map",
      sub: "Power (mW) vs. DC Gain (dB) across ACL-BO, Diff Evolution, Random, and valid SKY130 runs",
    },
    4: {
      title: "Active Scene [Step 04]: Winner Anatomy & 27-Corner PVT",
      sub: "Seed 20 Try #86 tuned transistor profile (left) & Gap 2 corner verification matrix (right)",
    },
  };

  window.activateScrollyStep = function (stepNum, shouldScroll = false) {
    state.storyScene = Number(stepNum);

    for (let i = 1; i <= 4; i++) {
      const card = document.getElementById("scrolly-step-" + i);
      const kicker = document.getElementById("scrolly-kicker-" + i);
      if (!card || !kicker) continue;
      card.classList.toggle("active", i === state.storyScene);
      card.classList.toggle("passed", i < state.storyScene);
      const status = i < state.storyScene ? "PASSED" : i === state.storyScene ? "ACTIVE NOW" : "NEXT";
      kicker.textContent = `STEP 0${i} · ${status}`;
    }

    document.querySelectorAll(".scrolly-scene-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.scene) === state.storyScene);
    });

    const meta = SCENE_META[state.storyScene];
    const titleEl = document.getElementById("scrolly-scene-title");
    const subEl = document.getElementById("scrolly-scene-sub");
    if (titleEl && meta) titleEl.textContent = meta.title;
    if (subEl && meta) subEl.textContent = meta.sub;

    if (shouldScroll) {
      state.storyScrollLockUntil = Date.now() + 700;
      const target = document.getElementById("scrolly-step-" + state.storyScene);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    updateScrollyReadout();
    drawScrollyScene();
  };

  function updateScrollyReadout() {
    const el = document.getElementById("scrolly-eval-readout");
    if (!el) return;
    const ev = state.storyEval;
    const phase = ev <= 20 ? "LHS_WARMUP" : "ACL_BO";
    let bestP = 0.619;
    let bestG = 80.9;

    if (state.storySeed === "all") {
      const val = BENCH.algorithms.ACL_BO.meanBsf[ev - 1];
      bestP = val != null ? val : 0.637;
      bestG = 78.4;
    } else {
      const sIdx = BENCH.seeds.indexOf(Number(state.storySeed));
      const run = BENCH.algorithms.ACL_BO.runs[sIdx >= 0 ? sIdx : 1];
      const traceVal = run.bsf[ev - 1];
      bestP = traceVal != null ? traceVal : run.best.p;
      bestG = run.best.g;
    }

    el.textContent = `Eval #${ev} / 200 · Phase: ${phase} · Best Power: ${bestP.toFixed(3)} mW (Gain ${bestG.toFixed(1)} dB)`;
  }

  window.onScrollyEvalScrub = function (val) {
    state.storyEval = Number(val);
    updateScrollyReadout();
    if (state.storyScene !== 2) activateScrollyStep(2, false);
    else drawScrollyScene();
  };

  window.onScrollySeedChange = function (val) {
    state.storySeed = val;
    updateScrollyReadout();
    drawScrollyScene();
  };

  window.toggleScrollyCompare = function () {
    state.storyCompare = !state.storyCompare;
    const btn = document.getElementById("scrolly-compare-btn");
    if (btn) {
      btn.classList.toggle("active", state.storyCompare);
      btn.innerHTML = state.storyCompare ? "Compare: Random / DE &#10003;" : "Compare: Random / DE";
    }
    drawScrollyScene();
  };

  function stopScrollyPlay() {
    state.storyPlaying = false;
    clearInterval(state.storyPlayTimer);
    const btn = document.getElementById("scrolly-play-btn");
    if (btn) btn.innerHTML = "&#9654; Play";
  }

  window.toggleScrollyPlay = function () {
    if (state.storyPlaying) {
      stopScrollyPlay();
      return;
    }
    if (state.storyScene !== 2) activateScrollyStep(2, false);
    if (state.storyEval >= 200) state.storyEval = 1;
    state.storyPlaying = true;
    const btn = document.getElementById("scrolly-play-btn");
    if (btn) btn.innerHTML = "&#10074;&#10074; Pause";
    state.storyPlayTimer = setInterval(() => {
      state.storyEval += 2;
      if (state.storyEval >= 200) {
        state.storyEval = 200;
        stopScrollyPlay();
      }
      const slider = document.getElementById("scrolly-slider");
      if (slider) slider.value = state.storyEval;
      updateScrollyReadout();
      drawScrollyScene();
    }, 35);
  };

  window.addEventListener(
    "scroll",
    () => {
      if (state.view !== "explore" || state.tab !== "story") return;
      if (Date.now() < state.storyScrollLockUntil) return;
      const focusY = window.innerHeight * 0.42;
      let closestStep = state.storyScene;
      let minDist = Infinity;
      for (let i = 1; i <= 4; i++) {
        const card = document.getElementById("scrolly-step-" + i);
        if (!card) continue;
        const rect = card.getBoundingClientRect();
        const center = rect.top + rect.height * 0.45;
        const dist = Math.abs(center - focusY);
        if (dist < minDist) {
          minDist = dist;
          closestStep = i;
        }
      }
      if (closestStep !== state.storyScene) {
        activateScrollyStep(closestStep, false);
      }
    },
    { passive: true }
  );

  function drawScrollyScene() {
    const canvas = document.getElementById("scrolly-canvas");
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas("scrolly-canvas", 235);
    ctx.fillStyle = "#121f38";
    ctx.fillRect(0, 0, w, h);

    if (state.storyScene === 1) {
      const pad = { l: 50, r: 22, t: 22, b: 34 };
      const pw = w - pad.l - pad.r;
      const ph = h - pad.t - pad.b;
      const xMap = (p) => pad.l + ((Math.min(2.2, Math.max(0.3, p)) - 0.3) / 1.9) * pw;
      const yMap = (g) => pad.t + ((90 - Math.min(90, Math.max(20, g))) / 70) * ph;

      ctx.fillStyle = "rgba(52, 211, 153, 0.10)";
      ctx.fillRect(xMap(0.3), yMap(90), xMap(1.0) - xMap(0.3), yMap(60) - yMap(90));
      ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(xMap(0.3), yMap(90), xMap(1.0) - xMap(0.3), yMap(60) - yMap(90));
      ctx.setLineDash([]);

      for (let i = 0; i < 160; i++) {
        const p = 0.45 + ((i * 73) % 100) / 62;
        const g = 24 + ((i * 41) % 100) * 0.54;
        if (p <= 1.0 && g >= 60) continue;
        ctx.fillStyle = "rgba(248, 113, 113, 0.32)";
        ctx.beginPath();
        ctx.arc(xMap(p), yMap(g), 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      BENCH.algorithms.ACL_BO.runs.forEach((r) => {
        r.feasiblePoints.forEach((pt) => {
          ctx.fillStyle = "rgba(52, 211, 153, 0.85)";
          ctx.beginPath();
          ctx.arc(xMap(pt.p), yMap(pt.g), 3.1, 0, Math.PI * 2);
          ctx.fill();
        });
      });

      ctx.fillStyle = "#fca311";
      ctx.beginPath();
      ctx.arc(xMap(0.619), yMap(80.92), 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = "bold 11px 'JetBrains Mono', monospace";
      ctx.fillStyle = "#fca311";
      ctx.fillText("ACL-BO 0.619 mW", xMap(0.619) + 10, yMap(80.92) + 4);
      ctx.fillStyle = "#34d399";
      ctx.fillText("FEASIBLE ISLAND (2.47%)", xMap(0.33), yMap(86));
      ctx.fillStyle = "#f87171";
      ctx.fillText("0 / 3,000 BROAD RANDOM PASS", xMap(1.12), yMap(34));
    } else if (state.storyScene === 2) {
      const pad = { l: 52, r: 22, t: 22, b: 34 };
      const pw = w - pad.l - pad.r;
      const ph = h - pad.t - pad.b;
      const yMin = 0.58;
      const yMax = 1.02;
      const xMap = (t) => pad.l + ((t - 1) / 199) * pw;
      const yMap = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * ph;

      ctx.strokeStyle = "#24375a";
      ctx.lineWidth = 1;
      ctx.font = "10.5px 'JetBrains Mono', monospace";
      ctx.fillStyle = "#8c9ab5";
      ctx.textAlign = "right";
      [0.6, 0.7, 0.8, 0.9, 1.0].forEach((yv) => {
        const y = yMap(yv);
        ctx.beginPath();
        ctx.moveTo(pad.l, y);
        ctx.lineTo(w - pad.r, y);
        ctx.stroke();
        ctx.fillText(yv.toFixed(2), pad.l - 8, y + 4);
      });

      ctx.textAlign = "center";
      [1, 25, 50, 75, 100, 125, 150, 175, 200].forEach((xv) => {
        ctx.fillText(String(xv), xMap(xv), h - 10);
      });

      const sIdx = state.storySeed === "all" ? -1 : BENCH.seeds.indexOf(Number(state.storySeed));
      const drawTrace = (arr, color, dash, width) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < arr.length; i++) {
          const v = arr[i];
          if (v == null) continue;
          const x = xMap(i + 1);
          const y = yMap(Math.min(yMax, Math.max(yMin, v)));
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      };

      const aclArr = sIdx === -1 ? BENCH.algorithms.ACL_BO.meanBsf : BENCH.algorithms.ACL_BO.runs[sIdx].bsf;
      const deArr = sIdx === -1 ? BENCH.algorithms.Differential_Evolution.meanBsf : BENCH.algorithms.Differential_Evolution.runs[sIdx].bsf;
      const rsArr = sIdx === -1 ? BENCH.algorithms.Random_Search.meanBsf : BENCH.algorithms.Random_Search.runs[sIdx].bsf;

      if (state.storyCompare) {
        drawTrace(rsArr, "#6f7f9e", [5, 4], 1.8);
        drawTrace(deArr, "#cbd5e1", [8, 4], 2.0);
      }
      drawTrace(aclArr, "#fca311", [], 2.8);

      const curX = xMap(state.storyEval);
      ctx.strokeStyle = "rgba(252, 163, 17, 0.65)";
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(curX, pad.t);
      ctx.lineTo(curX, h - pad.b);
      ctx.stroke();
      ctx.setLineDash([]);

      const curVal = aclArr[state.storyEval - 1];
      if (curVal != null) {
        const cy = yMap(Math.min(yMax, Math.max(yMin, curVal)));
        ctx.fillStyle = "#fca311";
        ctx.beginPath();
        ctx.arc(curX, cy, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.textAlign = "left";
      ctx.fillStyle = "#fca311";
      ctx.fillText("— ACL-BO", w - 125, 24);
      if (state.storyCompare) {
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText("-- Diff Evol", w - 125, 40);
        ctx.fillStyle = "#8c9ab5";
        ctx.fillText(".. Random", w - 125, 56);
      }
    } else if (state.storyScene === 3) {
      const pad = { l: 52, r: 22, t: 22, b: 34 };
      const pw = w - pad.l - pad.r;
      const ph = h - pad.t - pad.b;
      const xMap = (p) => pad.l + ((Math.min(1.06, Math.max(0.58, p)) - 0.58) / 0.48) * pw;
      const yMap = (g) => pad.t + ((88 - Math.min(88, Math.max(56, g))) / 32) * ph;

      ctx.strokeStyle = "#24375a";
      ctx.font = "10.5px 'JetBrains Mono', monospace";
      ctx.fillStyle = "#8c9ab5";
      ctx.textAlign = "right";
      [60, 68, 76, 84].forEach((gv) => {
        const y = yMap(gv);
        ctx.beginPath();
        ctx.moveTo(pad.l, y);
        ctx.lineTo(w - pad.r, y);
        ctx.stroke();
        ctx.fillText(gv + " dB", pad.l - 8, y + 4);
      });

      BENCH.algorithms.Random_Search.runs.forEach((r) => {
        r.feasiblePoints.forEach((pt) => {
          ctx.fillStyle = "rgba(111, 127, 158, 0.55)";
          ctx.beginPath();
          ctx.arc(xMap(pt.p), yMap(pt.g), 3, 0, Math.PI * 2);
          ctx.fill();
        });
      });

      BENCH.algorithms.Differential_Evolution.runs.forEach((r) => {
        r.feasiblePoints.forEach((pt) => {
          ctx.fillStyle = "rgba(203, 213, 225, 0.7)";
          ctx.beginPath();
          ctx.arc(xMap(pt.p), yMap(pt.g), 3.4, 0, Math.PI * 2);
          ctx.fill();
        });
      });

      BENCH.algorithms.ACL_BO.runs.forEach((r) => {
        r.feasiblePoints.forEach((pt) => {
          ctx.fillStyle = "#fca311";
          ctx.beginPath();
          ctx.arc(xMap(pt.p), yMap(pt.g), 4.4, 0, Math.PI * 2);
          ctx.fill();
        });
      });

      ctx.textAlign = "left";
      ctx.fillStyle = "#fca311";
      ctx.fillText("● ACL-BO Pareto Hits (0.619–0.659 mW)", pad.l + 10, 24);
      ctx.fillStyle = "#cbd5e1";
      ctx.fillText("● Diff Evolution", pad.l + 10, 40);
      ctx.fillStyle = "#8c9ab5";
      ctx.fillText("● Random Search", pad.l + 10, 56);
    } else {
      const win = BENCH.algorithms.ACL_BO.runs[1].best;
      const names = BENCH.mockParamNames;
      const bounds = BENCH.mockBounds;

      ctx.font = "bold 11px 'JetBrains Mono', monospace";
      ctx.fillStyle = "#fca311";
      ctx.textAlign = "left";
      ctx.fillText("SEED 20 #86 · 8 TUNED KNOBS", 18, 24);

      win.x.forEach((val, idx) => {
        const y = 40 + idx * 25;
        const [lo, hi] = bounds[idx];
        const pct = Math.max(0.08, Math.min(1, (val - lo) / (hi - lo)));
        ctx.fillStyle = "#b0b8c9";
        ctx.fillText(names[idx], 18, y + 10);
        ctx.fillStyle = "#1f3154";
        ctx.fillRect(74, y, w * 0.42, 11);
        ctx.fillStyle = "#fca311";
        ctx.fillRect(74, y, w * 0.42 * pct, 11);
      });

      const gx = w * 0.58;
      ctx.fillStyle = "#34d399";
      ctx.fillText("27-CORNER PVT MATRIX (GAP 2)", gx, 24);
      const corners = ["tt", "ss", "ff"];
      const temps = ["-40°C", "27°C", "125°C"];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          const bx = gx + c * 62;
          const by = 46 + r * 58;
          const isNom = r === 1 && c === 0;
          ctx.fillStyle = isNom ? "rgba(252, 163, 17, 0.22)" : "rgba(31, 49, 84, 0.7)";
          ctx.strokeStyle = isNom ? "#fca311" : "rgba(230,230,228,0.18)";
          ctx.strokeRect(bx, by, 54, 46);
          ctx.fillRect(bx, by, 54, 46);
          ctx.fillStyle = isNom ? "#fca311" : "#e6e6e4";
          ctx.fillText(`${corners[c]}·${temps[r]}`, bx + 5, by + 20);
          ctx.fillStyle = "#8c9ab5";
          ctx.fillText("3 VDDs", bx + 5, by + 36);
        }
      }
    }
  }

  // ---------------- INIT ----------------
  function init() {
    renderStaticTables();
    renderSkyTable();
    renderPlayground();
    renderPVTMatrix();
    renderCodeExplorer();
    updateBenchmarkKPIs();
    attachCanvasEvents();

    // Pre-populate Inspector DOM with ACL-BO Seed 20 Winner (closed initially)
    const bd = BENCH.algorithms.ACL_BO.runs[1].best;
    inspectDesign({
      title: `Seed 20 · Try #${bd.run}`,
      subtitle: "ACL-BO lowest-power winner · PASS",
      p: bd.p,
      g: bd.g,
      pm: bd.pm,
      gbw: bd.gbw,
      feasible: true,
      x: bd.x,
      isSky: false,
    }, false);

    window.addEventListener("resize", () => {
      if (state.view !== "explore") return;
      if (state.tab === "benchmarks") {
        drawConvergence();
        drawPareto();
      } else if (state.tab === "library") {
        drawSkyScatter();
      }
    });
  }

  init();
})();

/* ==================== LIVELY MOTION & MICRO-INTERACTIONS ==================== */
(function initMotion() {
  const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (prefersReduced) return;

  // 1. Silicon Interconnect Trace & Electron-Packet Background Canvas (Home View)
  const bgCanvas = document.getElementById("bg-circuit-canvas");
  if (bgCanvas) {
    const ctx = bgCanvas.getContext("2d");
    let width = 0;
    let height = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const mouse = { x: -9999, y: -9999 };
    const nodes = [];
    const pulses = [];
    const ripples = [];
    const NODE_COUNT = 44;

    function resizeBg() {
      width = window.innerWidth;
      height = window.innerHeight;
      bgCanvas.width = width * dpr;
      bgCanvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function seedNodes() {
      nodes.length = 0;
      for (let i = 0; i < NODE_COUNT; i++) {
        nodes.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 0.52,
          vy: (Math.random() - 0.5) * 0.52,
          r: Math.random() * 2 + 1.4,
          amber: i % 3 === 0,
        });
      }
    }

    resizeBg();
    seedNodes();
    window.addEventListener("resize", () => {
      resizeBg();
      seedNodes();
    });

    window.addEventListener("mousemove", (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    });
    window.addEventListener("mouseleave", () => {
      mouse.x = -9999;
      mouse.y = -9999;
    });
    window.addEventListener("click", (e) => {
      const homeView = document.getElementById("home-view");
      if (homeView && !homeView.classList.contains("hidden")) {
        ripples.push({ x: e.clientX, y: e.clientY, r: 6, alpha: 0.55 });
      }
    });

    function animateBg() {
      const homeView = document.getElementById("home-view");
      if (homeView && !homeView.classList.contains("hidden")) {
        ctx.clearRect(0, 0, width, height);

        // Subtle silicon wafer grid lines
        ctx.strokeStyle = "rgba(148, 163, 184, 0.045)";
        ctx.lineWidth = 1;
        const grid = 64;
        for (let gx = 0; gx < width; gx += grid) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, height);
          ctx.stroke();
        }
        for (let gy = 0; gy < height; gy += grid) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(width, gy);
          ctx.stroke();
        }

        // Click shockwave ripples
        for (let k = ripples.length - 1; k >= 0; k--) {
          const rp = ripples[k];
          rp.r += 4.5;
          rp.alpha *= 0.94;
          ctx.beginPath();
          ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(252, 163, 17, ${rp.alpha.toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          if (rp.alpha < 0.02) ripples.splice(k, 1);
        }

        // Update & draw circuit nodes + traces
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          n.x += n.vx;
          n.y += n.vy;

          if (n.x < 0 || n.x > width) n.vx *= -1;
          if (n.y < 0 || n.y > height) n.vy *= -1;

          // Interactive cursor probe lines
          const mdx = mouse.x - n.x;
          const mdy = mouse.y - n.y;
          const mdist = Math.hypot(mdx, mdy);
          if (mdist < 195 && mdist > 1) {
            ctx.beginPath();
            ctx.moveTo(n.x, n.y);
            ctx.lineTo(mouse.x, mouse.y);
            ctx.strokeStyle = `rgba(252, 163, 17, ${(1 - mdist / 195) * 0.36})`;
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }

          for (let j = i + 1; j < nodes.length; j++) {
            const m = nodes[j];
            const dx = n.x - m.x;
            const dy = n.y - m.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 155) {
              const alpha = (1 - dist / 155) * 0.24;
              ctx.beginPath();
              ctx.moveTo(n.x, n.y);
              ctx.lineTo(m.x, m.y);
              ctx.strokeStyle = n.amber || m.amber
                ? `rgba(252, 163, 17, ${alpha})`
                : `rgba(148, 163, 184, ${alpha})`;
              ctx.lineWidth = 1;
              ctx.stroke();

              // Spawn traveling electron packets along active amber traces
              if ((n.amber || m.amber) && pulses.length < 22 && Math.random() < 0.0025) {
                pulses.push({ a: n, b: m, t: 0, speed: 0.016 + Math.random() * 0.015 });
              }
            }
          }

          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fillStyle = n.amber
            ? "rgba(252, 163, 17, 0.85)"
            : "rgba(176, 184, 201, 0.5)";
          ctx.fill();
        }

        // Draw traveling electron packets
        for (let p = pulses.length - 1; p >= 0; p--) {
          const pk = pulses[p];
          pk.t += pk.speed;
          if (pk.t >= 1) {
            pulses.splice(p, 1);
            continue;
          }
          const px = pk.a.x + (pk.b.x - pk.a.x) * pk.t;
          const py = pk.a.y + (pk.b.y - pk.a.y) * pk.t;
          ctx.beginPath();
          ctx.arc(px, py, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = "#FFD166";
          ctx.fill();
        }
      }
      requestAnimationFrame(animateBg);
    }
    requestAnimationFrame(animateBg);
  }

  // 2. Live Oscilloscope AC Gain & cEI Surrogate Waveform inside Hero Card
  const waveCanvas = document.getElementById("hero-wave-canvas");
  if (waveCanvas) {
    const wCtx = waveCanvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let phase = 0;

    function drawWave() {
      const rect = waveCanvas.parentElement.getBoundingClientRect();
      const w = Math.max(240, Math.floor(rect.width - 24));
      const h = 44;
      if (waveCanvas.width !== w * dpr) {
        waveCanvas.width = w * dpr;
        waveCanvas.height = h * dpr;
        wCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const homeView = document.getElementById("home-view");
      if (homeView && !homeView.classList.contains("hidden")) {
        wCtx.clearRect(0, 0, w, h);
        phase += 0.055;

        // Center baseline
        wCtx.strokeStyle = "rgba(148, 163, 184, 0.14)";
        wCtx.lineWidth = 1;
        wCtx.beginPath();
        wCtx.moveTo(0, h / 2);
        wCtx.lineTo(w, h / 2);
        wCtx.stroke();

        // Emerald phase-margin harmonic wave
        wCtx.beginPath();
        wCtx.strokeStyle = "rgba(52, 211, 153, 0.55)";
        wCtx.lineWidth = 1.4;
        for (let x = 0; x <= w; x += 3) {
          const env = Math.sin((x / w) * Math.PI);
          const y = h / 2 + Math.cos(x * 0.045 - phase * 0.85) * 11 * env;
          if (x === 0) wCtx.moveTo(x, y);
          else wCtx.lineTo(x, y);
        }
        wCtx.stroke();

        // Primary amber small-signal output wave
        wCtx.beginPath();
        wCtx.strokeStyle = "#FCA311";
        wCtx.lineWidth = 2;
        let lastX = 0, lastY = h / 2;
        for (let x = 0; x <= w; x += 2) {
          const env = Math.sin((x / w) * Math.PI);
          const y =
            h / 2 +
            (Math.sin(x * 0.065 + phase) * 12 + Math.sin(x * 0.14 - phase * 1.4) * 3.5) * env;
          if (x === 0) wCtx.moveTo(x, y);
          else wCtx.lineTo(x, y);
          lastX = x;
          lastY = y;
        }
        wCtx.stroke();

        // Glowing leading probe dot
        const probeX = ((phase * 28) % (w - 16)) + 8;
        const envP = Math.sin((probeX / w) * Math.PI);
        const probeY =
          h / 2 +
          (Math.sin(probeX * 0.065 + phase) * 12 + Math.sin(probeX * 0.14 - phase * 1.4) * 3.5) * envP;
        wCtx.beginPath();
        wCtx.arc(probeX, probeY, 3.2, 0, Math.PI * 2);
        wCtx.fillStyle = "#FFD166";
        wCtx.fill();
      }
      requestAnimationFrame(drawWave);
    }
    requestAnimationFrame(drawWave);
  }

  // 3. Gliding Segmented Tab Indicator
  const segTabs = document.querySelector(".seg-tabs");
  let segPill = null;
  if (segTabs) {
    segPill = document.createElement("div");
    segPill.className = "seg-pill-bg";
    segTabs.prepend(segPill);
  }

  function moveSegPill() {
    if (!segTabs || !segPill) return;
    const activeTab = segTabs.querySelector(".seg-tab.active");
    if (!activeTab) return;
    const parentRect = segTabs.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    if (tabRect.width === 0) return;
    segPill.style.width = `${tabRect.width}px`;
    segPill.style.transform = `translateX(${tabRect.left - parentRect.left - 4}px)`;
  }
  window.addEventListener("resize", moveSegPill);

  // 4. Scroll-Triggered Staggered Reveals & Top Progress Bar
  const revealSelector = ".portal, .chapter-card, .story-band, .kpi-grid > *, .bento-2col > *, .card";
  const revealTargets = document.querySelectorAll(revealSelector);

  revealTargets.forEach((el, idx) => {
    el.classList.add("reveal");
    el.style.transitionDelay = `${Math.min((idx % 4) * 75, 240)}ms`;
  });

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.06, rootMargin: "0px 0px -15px 0px" }
  );
  revealTargets.forEach((el) => observer.observe(el));

  const scrollProg = document.getElementById("scroll-progress");
  window.addEventListener("scroll", () => {
    if (!scrollProg) return;
    const docH = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docH > 0 ? Math.min(100, Math.max(0, (window.scrollY / docH) * 100)) : 0;
    scrollProg.style.width = `${pct}%`;
  }, { passive: true });

  function revealVisiblePanel() {
    const activeItems = document.querySelectorAll(
      ".tab-panel:not(.hidden) .reveal, #home-view:not(.hidden) .reveal"
    );
    activeItems.forEach((el, idx) => {
      el.classList.remove("is-visible");
      el.style.transitionDelay = `${Math.min((idx % 5) * 65, 260)}ms`;
    });
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        activeItems.forEach((el) => el.classList.add("is-visible"));
      });
    });
  }

  // 5. Auto-Sweep Convergence Race Animation on Tab Open
  let autoSweepId = null;
  function playConvergenceEntrance() {
    cancelAnimationFrame(autoSweepId);
    const slider = document.getElementById("try-slider");
    const readout = document.getElementById("try-readout");
    if (!slider || !readout) return;
    const duration = 950;
    const start = performance.now();
    function step(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.max(1, Math.round(eased * 200));
      slider.value = val;
      readout.textContent = `Try ${val} / 200`;
      if (typeof window.onTryScrub === "function") {
        window.onTryScrub(val);
      }
      if (p < 1) {
        autoSweepId = requestAnimationFrame(step);
      }
    }
    autoSweepId = requestAnimationFrame(step);
  }

  // Wrap switchTab & goHome so every transition feels alive
  const origSwitchTab = window.switchTab;
  if (typeof origSwitchTab === "function") {
    window.switchTab = function (...args) {
      origSwitchTab.apply(this, args);
      requestAnimationFrame(moveSegPill);
      revealVisiblePanel();
      if (args[0] === "benchmarks") {
        const bestEl = document.getElementById("kpi-best-val");
        const target = parseFloat(bestEl?.textContent || "0.619");
        animateCountUp(bestEl, target, 3, "");
        playConvergenceEntrance();
      }
    };
  }

  const origGoHome = window.goHome;
  if (typeof origGoHome === "function") {
    window.goHome = function (...args) {
      origGoHome.apply(this, args);
      revealVisiblePanel();
      animateCountUp(document.querySelector(".rp-val"), 0.619, 3, " mW");
    };
  }

  // 6. 3D Mouse-Tracking Tilt on Hero OTA Schematic Card
  const heroCard = document.querySelector(".hero-card");
  if (heroCard) {
    heroCard.addEventListener("mousemove", (e) => {
      const rect = heroCard.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      heroCard.style.transform =
        `perspective(950px) rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg) translateY(-3px)`;
    });
    heroCard.addEventListener("mouseleave", () => {
      heroCard.style.transform = "perspective(950px) rotateX(0deg) rotateY(0deg) translateY(0px)";
    });
  }

  // 7. Magnetic Pull on Primary & Inspector Buttons
  document.querySelectorAll(".btn-primary, .btn-inspector").forEach((btn) => {
    btn.addEventListener("mousemove", (e) => {
      const rect = btn.getBoundingClientRect();
      const dx = (e.clientX - rect.left - rect.width / 2) * 0.22;
      const dy = (e.clientY - rect.top - rect.height / 2) * 0.22;
      btn.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.transform = "translate(0px, 0px)";
    });
  });

  // 8. Cursor Spotlight Glow on Portal & Chapter Cards
  document.querySelectorAll(".portal, .chapter-card").forEach((card) => {
    card.addEventListener("mousemove", (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
      card.style.setProperty("--my", `${e.clientY - rect.top}px`);
    });
  });

  // 9. Live Playground Verdict Pulse on Knob Slide
  const origOnKnobSlide = window.onKnobSlide;
  if (typeof origOnKnobSlide === "function") {
    let prevPass = true;
    window.onKnobSlide = function (...args) {
      origOnKnobSlide.apply(this, args);
      const banner = document.getElementById("live-status-banner");
      if (!banner) return;
      const isPass = banner.classList.contains("pass");
      if (isPass !== prevPass) {
        banner.classList.remove("pulse-pass", "shake-fail");
        void banner.offsetWidth;
        banner.classList.add(isPass ? "pulse-pass" : "shake-fail");
        prevPass = isPass;
      }
    };
  }

  // 10. Smooth Numeric Count-Up Helper
  function animateCountUp(el, target, decimals, suffix) {
    if (!el || isNaN(target)) return;
    const duration = 950;
    const start = performance.now();
    function tick(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = (target * eased).toFixed(decimals) + suffix;
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // Initial Hero count-up + pill alignment
  animateCountUp(document.querySelector(".rp-val"), 0.619, 3, " mW");
  requestAnimationFrame(moveSegPill);
})();
