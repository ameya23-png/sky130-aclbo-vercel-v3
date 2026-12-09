/* ==========================================================================
   ACL-BO / SKY130 — Interactive Application Controller (Zero-Build Vanilla JS)
   ========================================================================== */
(function () {
  "use strict";

  const BENCH = window.BENCHMARK_DATA;
  const SKY = window.SKY130_DATA;
  const SOURCES = window.SOURCE_CODE_DATA;
  const BOUNDS = BENCH.param_bounds;
  const PARAM_KEYS = ["W12", "W34", "W5", "W6", "W7", "L", "Ibias", "Cc"];

  const state = {
    view: "home",
    tab: "story",
    seed: "20",
    storyStep: 0,
    storyEval: 200,
    storyPlaying: false,
    storyShowBaselines: true,
    storyScrollLockUntil: 0,
    benchEval: 200,
    benchPlaying: false,
    paretoY: "gain_db",
    skyY: "gain_db",
    skyFilter: "all",
    skySort: "power_asc",
    skySearch: "",
    activeCodeIdx: 0,
    inspectorDesign: BENCH.winner,
    playgroundParams: Object.assign({}, BENCH.winner.params),
    paretoHitPoints: [],
    skyHitPoints: []
  };

  /* ==================== 1. ANALYTICAL OTA PHYSICS (mock_spice.py) ==================== */
  function evaluateOTA(p, corner = "tt", temp = 27.0, vdd = 1.8) {
    const pMu = { tt: 1.0, ff: 1.13, ss: 0.88 }[corner];
    const pLam = { tt: 1.0, ff: 1.08, ss: 0.92 }[corner];
    const tScale = Math.pow(300.15 / (temp + 273.15), 1.25);
    const vScale = vdd / 1.8;

    const muN = 290e-6 * pMu * tScale;
    const muP = 115e-6 * pMu * tScale;
    const cl = 5.0e-12;

    const ib = p.Ibias * 1e-6;
    const id1 = ib * 0.5;
    const mirrorRatio = p.W7 / Math.max(p.W5, 0.5);
    const id6 = ib * mirrorRatio;

    const vt = 0.02585 * (temp + 273.15) / 300.15;
    const gm1S = Math.sqrt(2.0 * muN * (p.W12 / p.L) * id1);
    const gm1W = id1 / (1.38 * vt);
    const gm1 = 1.0 / Math.hypot(1.0 / gm1S, 1.0 / gm1W);

    const gm6S = Math.sqrt(2.0 * muP * (p.W6 / p.L) * id6);
    const gm6W = id6 / (1.45 * vt);
    const gm6 = 1.0 / Math.hypot(1.0 / gm6S, 1.0 / gm6W);

    const lamN = (0.095 / Math.pow(p.L, 0.85)) * pLam;
    const lamP = (0.115 / Math.pow(p.L, 0.85)) * pLam;
    const ro1 = 1.0 / ((lamN + lamP) * id1);
    const ro2 = 1.0 / ((lamN + lamP) * id6);

    const vov1 = Math.sqrt(2.0 * id1 / Math.max(muN * (p.W12 / p.L), 1e-12));
    const vov3 = Math.sqrt(2.0 * id1 / Math.max(muP * (p.W34 / p.L), 1e-12));
    const vov5 = Math.sqrt(2.0 * ib  / Math.max(muN * (p.W5  / p.L), 1e-12));
    const vov6 = Math.sqrt(2.0 * id6 / Math.max(muP * (p.W6  / p.L), 1e-12));

    const hr1 = vdd - (0.50 + vov1 + vov3 + vov5);
    const hr1F = hr1 > 0.14 ? 1.0 : Math.max(0.06, Math.exp(5.5 * (hr1 - 0.14)));
    const hr2 = vdd - (0.46 + vov6 + vov5);
    const hr2F = hr2 > 0.12 ? 1.0 : Math.max(0.06, Math.exp(5.5 * (hr2 - 0.12)));

    const bal = Math.abs(Math.log((p.W6 / Math.max(p.W34, 0.5)) / Math.max(2.0 * mirrorRatio, 0.25)));
    const balF = bal < 0.75 ? 1.0 : Math.max(0.45, Math.exp(-0.55 * (bal - 0.75)));

    const avTotal = Math.max(gm1 * ro1 * hr1F * gm6 * ro2 * hr2F * balF, 1.0);
    const gain_db = 20.0 * Math.log10(avTotal);

    const ccF = p.Cc * 1e-12;
    const gbwHz = gm1 / (2.0 * Math.PI * ccF);
    const gbw_mhz = (gbwHz / 1e6) * (0.88 + 0.12 * hr1F);

    const cPar2 = (p.W6 + p.W7) * p.L * 1.45e-15 + 0.14e-12;
    const cGs6 = p.W6 * p.L * 2.0e-15;
    const fP2 = gm6 / (2.0 * Math.PI * (cl + cPar2 + 0.13 * cGs6 * (cl / Math.max(ccF, 1e-13))));
    const fZ1 = (1.55 * gm6) / (2.0 * Math.PI * ccF);
    const gm3 = Math.sqrt(2.0 * muP * (p.W34 / p.L) * id1);
    const fP3 = gm3 / (2.0 * Math.PI * Math.max(p.W34 * p.L * 2.5e-15, 1e-16));

    let pm_deg = 90.0
      - (Math.atan(gbwHz / Math.max(fP2, 1.0)) * 180) / Math.PI
      - 0.65 * (Math.atan(gbwHz / Math.max(fZ1, 1.0)) * 180) / Math.PI
      - 0.30 * (Math.atan(gbwHz / Math.max(fP3, 1.0)) * 180) / Math.PI;
    pm_deg = Math.max(0, Math.min(90, pm_deg));

    const power_mw = vdd * (ib + id6 + 0.10 * ib) * 1e3 * (1.0 + 0.015 * (vScale - 1.0));
    const passed = gain_db >= 60.0 && gbw_mhz >= 50.0 && pm_deg >= 60.0 && power_mw <= 1.0;

    return {
      gain_db: Number(gain_db.toFixed(2)),
      gbw_mhz: Number(gbw_mhz.toFixed(2)),
      pm_deg: Number(pm_deg.toFixed(2)),
      power_mw: Number(power_mw.toFixed(4)),
      passed,
      f_p2_mhz: Number((fP2 / 1e6).toFixed(1)),
      f_z1_mhz: Number((fZ1 / 1e6).toFixed(1))
    };
  }

  /* ==================== 2. UTILITIES & HiDPI CANVAS ==================== */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function showToast(msg) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => t.classList.add("hidden"), 2300);
  }

  function setupHiDPI(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(10, Math.floor(rect.width));
    const h = Math.max(10, Math.floor(rect.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /* ==================== 3. VIEW & TAB ROUTING ==================== */
  function updateTabGlider() {
    const activeBtn = $(`.tab-btn[data-tab="${state.tab}"]`);
    const glider = $("#tab-glider");
    if (!activeBtn || !glider) return;
    glider.style.width = `${activeBtn.offsetWidth}px`;
    glider.style.transform = `translateX(${activeBtn.offsetLeft - 4}px)`;
  }

  function openExploreTab(tabName) {
    state.view = "explore";
    state.tab = tabName;
    $("#home-view").classList.add("hidden");
    $("#explore-view").classList.remove("hidden");

    $$(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    $$(".tab-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${tabName}`));

    window.scrollTo({ top: 0, behavior: "instant" });
    requestAnimationFrame(() => {
      updateTabGlider();
      renderActiveTab();
    });
  }

  function goHome() {
    state.view = "home";
    $("#explore-view").classList.add("hidden");
    $("#home-view").classList.remove("hidden");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function renderActiveTab() {
    if (state.tab === "story") renderStoryCanvas();
    else if (state.tab === "benchmarks") {
      renderConvergenceCanvas();
      renderParetoCanvas();
    } else if (state.tab === "library") {
      renderSkyScatter();
    } else if (state.tab === "code") {
      renderPlaygroundOutputs();
    }
  }

  /* ==================== 4. HOME BACKGROUND, 3D TILT & OSCILLOSCOPE ==================== */
  function initHomeVisuals() {
    const bgCanvas = $("#bg-circuit-canvas");
    const waveCanvas = $("#hero-wave-canvas");
    let mouseX = 0.5, mouseY = 0.5;
    window.addEventListener("mousemove", (e) => {
      mouseX = e.clientX / window.innerWidth;
      mouseY = e.clientY / window.innerHeight;
    }, { passive: true });

    const traces = Array.from({ length: 24 }, (_, i) => ({
      x: (i * 73) % 100,
      y: (i * 41) % 100,
      len: 14 + (i % 5) * 7,
      horiz: i % 2 === 0,
      speed: 0.004 + (i % 4) * 0.002,
      phase: i * 0.45
    }));

    const card = $("#hero-card");
    if (card) {
      card.addEventListener("mousemove", (e) => {
        const r = card.getBoundingClientRect();
        const rx = ((e.clientY - r.top) / r.height - 0.5) * -8;
        const ry = ((e.clientX - r.left) / r.width - 0.5) * 9;
        card.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
      });
      card.addEventListener("mouseleave", () => {
        card.style.transform = "rotateX(0deg) rotateY(0deg)";
      });
    }

    $$(".ota-block").forEach((g) => {
      g.addEventListener("click", () => {
        const key = g.dataset.param;
        const b = BOUNDS[key];
        showToast(`${b.label}: ${BENCH.winner.params[key]} ${b.unit} (Seed 20 #86)`);
      });
    });

    let t = 0;
    function frame() {
      t += 0.03;
      if (state.view === "home" && bgCanvas && waveCanvas) {
        const { ctx, w, h } = setupHiDPI(bgCanvas);
        ctx.clearRect(0, 0, w, h);
        const px = (mouseX - 0.5) * 18;
        const py = (mouseY - 0.5) * 18;
        traces.forEach((tr) => {
          const x1 = (tr.x / 100) * w + px;
          const y1 = (tr.y / 100) * h + py;
          const x2 = tr.horiz ? x1 + (tr.len / 100) * w : x1;
          const y2 = tr.horiz ? y1 : y1 + (tr.len / 100) * h;
          ctx.strokeStyle = "rgba(148, 179, 224, 0.14)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          const prog = (t * tr.speed * 18 + tr.phase) % 1;
          const bx = x1 + (x2 - x1) * prog;
          const by = y1 + (y2 - y1) * prog;
          ctx.fillStyle = tr.horiz ? "rgba(252,163,17,0.85)" : "rgba(52,211,153,0.75)";
          ctx.beginPath();
          ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
          ctx.fill();
        });

        const osc = setupHiDPI(waveCanvas);
        const octx = osc.ctx;
        octx.clearRect(0, 0, osc.w, osc.h);
        octx.strokeStyle = "rgba(148,179,224,0.12)";
        octx.beginPath();
        octx.moveTo(0, osc.h * 0.5);
        octx.lineTo(osc.w, osc.h * 0.5);
        octx.stroke();

        octx.strokeStyle = "#FCA311";
        octx.lineWidth = 1.8;
        octx.beginPath();
        for (let x = 0; x <= osc.w; x += 3) {
          const y = osc.h * 0.5 + Math.sin(x * 0.055 - t * 2.2) * (osc.h * 0.32) * Math.exp(-x / (osc.w * 1.9));
          x === 0 ? octx.moveTo(x, y) : octx.lineTo(x, y);
        }
        octx.stroke();

        octx.strokeStyle = "#34D399";
        octx.lineWidth = 1.5;
        octx.beginPath();
        for (let x = 0; x <= osc.w; x += 3) {
          const u = x / osc.w;
          const peak = Math.exp(-Math.pow((u - (0.35 + 0.15 * Math.sin(t * 0.6))) / 0.11, 2));
          const y = osc.h * 0.84 - peak * (osc.h * 0.64);
          x === 0 ? octx.moveTo(x, y) : octx.lineTo(x, y);
        }
        octx.stroke();
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ==================== 5. SLIDE-OVER CIRCUIT INSPECTOR DRAWER ==================== */
  function openInspector(design) {
    if (design) state.inspectorDesign = design;
    const d = state.inspectorDesign;
    $("#insp-badge").textContent = d.is_winner ? "ACL-BO WINNER" : (d.source || (d.algo || "CUSTOM").toUpperCase());
    $("#insp-title").textContent = d.title || d.id || "Circuit Design";

    const specs = [
      { name: "DC Gain", val: `${d.gain_db} dB`, req: "≥ 60 dB", ok: d.gain_db >= 60 },
      { name: "GBW", val: `${d.gbw_mhz} MHz`, req: "≥ 50 MHz", ok: d.gbw_mhz >= 50 },
      { name: "Phase Margin", val: `${d.pm_deg}°`, req: "≥ 60°", ok: d.pm_deg >= 60 },
      { name: "DC Power", val: `${Number(d.power_mw).toFixed(4)} mW`, req: "≤ 1.0 mW", ok: d.power_mw <= 1.0 }
    ];
    $("#insp-specs").innerHTML = specs.map((s) => `
      <div class="spec-tile ${s.ok ? "pass" : "fail"}">
        <div class="st-top"><span>${s.name}</span><span class="${s.ok ? "text-emerald" : "text-coral"}">${s.ok ? "PASS" : "FAIL"}</span></div>
        <div class="st-val">${s.val}</div>
        <div class="st-req">Spec: ${s.req}</div>
      </div>
    `).join("");

    $("#insp-knobs").innerHTML = PARAM_KEYS.map((k) => {
      const b = BOUNDS[k];
      const v = d.params[k];
      const pct = Math.max(3, Math.min(100, ((v - b.min) / (b.max - b.min)) * 100));
      return `
        <div class="knob-row">
          <div class="knob-top">
            <span><strong>${k}</strong> <span class="text-muted">${b.label}</span></span>
            <span class="text-amber">${v} ${b.unit}</span>
          </div>
          <div class="knob-bar"><div class="knob-fill" style="width:${pct.toFixed(1)}%"></div></div>
        </div>
      `;
    }).join("");

    $("#inspector-backdrop").classList.remove("hidden");
    $("#inspector-drawer").classList.add("open");
    $("#inspector-drawer").setAttribute("aria-hidden", "false");
  }

  function closeInspector() {
    $("#inspector-backdrop").classList.add("hidden");
    $("#inspector-drawer").classList.remove("open");
    $("#inspector-drawer").setAttribute("aria-hidden", "true");
  }

  /* ==================== 6. TAB 01: GUIDED SCROLLYTELLING ==================== */
  const STORY_META = [
    { kicker: "SCENE 01 · DESIGN SPACE YIELD", title: "0-in-3,000 Broad LHS vs. 2.47% Feasible Island" },
    { kicker: "SCENE 02 · CONVERGENCE RACE", title: "ACL-BO Breaks the 0.62 mW Barrier (20 LHS + 5 GPs)" },
    { kicker: "SCENE 03 · PARETO & REAL SPICE", title: "ACL-BO vs. DE, Random & 148 Real SKY130 SPICE Runs" },
    { kicker: "SCENE 04 · WINNER ANATOMY & PVT", title: "Seed 20 #86 Transistor Profile & 27-Corner PVT Readiness" }
  ];

  function setStoryStep(stepIdx, fromClick = false) {
    const clamped = Math.max(0, Math.min(3, stepIdx));
    state.storyStep = clamped;
    $$(".story-card").forEach((c) => c.classList.toggle("active", Number(c.dataset.step) === clamped));
    $$(".scene-pill[data-scene]").forEach((b) => b.classList.toggle("active", Number(b.dataset.scene) === clamped));
    $("#story-stage-kicker").textContent = STORY_META[clamped].kicker;
    $("#story-stage-title").textContent = STORY_META[clamped].title;

    if (fromClick) {
      state.storyScrollLockUntil = Date.now() + 700;
      const targetCard = $(`.story-card[data-step="${clamped}"]`);
      if (targetCard) targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    renderStoryCanvas();
  }

  function renderStoryCanvas() {
    const canvas = $("#story-canvas");
    if (!canvas || state.tab !== "story") return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);

    const pad = { l: 54, r: 22, t: 24, b: 40 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;

    if (state.storyStep === 0) {
      const sx = (p) => pad.l + ((p - 0.1) / 2.3) * pw;
      const sy = (g) => pad.t + ph - ((g - 15) / 68) * ph;
      ctx.fillStyle = "rgba(52, 211, 153, 0.11)";
      ctx.fillRect(sx(0.1), sy(83), sx(1.0) - sx(0.1), sy(60) - sy(83));
      ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(sx(0.1), sy(83), sx(1.0) - sx(0.1), sy(60) - sy(83));
      ctx.setLineDash([]);

      SKY.infeasible_cloud.forEach((pt) => {
        ctx.fillStyle = pt.broad ? "rgba(248, 113, 113, 0.35)" : "rgba(148, 163, 184, 0.35)";
        ctx.beginPath();
        ctx.arc(sx(pt.power_mw), sy(pt.gain_db), 2.4, 0, Math.PI * 2);
        ctx.fill();
      });
      SKY.feasible_designs.forEach((d) => {
        ctx.fillStyle = "#FCA311";
        ctx.beginPath();
        ctx.arc(sx(d.power_mw), sy(d.gain_db), 3.3, 0, Math.PI * 2);
        ctx.fill();
      });
      drawAxes(ctx, w, h, pad, "DC Power (mW)", "DC Gain (dB)", "0.1", "2.4", "15", "83");
      $("#story-footer-readout").innerHTML = `Broad LHS: <strong class="text-coral">0 / 3,000 (0.00%)</strong> · Focused Island: <strong class="text-amber">148 / 6,000 (2.47%)</strong>`;
    } else if (state.storyStep === 1) {
      drawConvergenceChart(ctx, w, h, state.storyEval, state.storyShowBaselines);
      const tIdx = state.storyEval - 1;
      const curSeed = state.seed === "all" ? null : BENCH.seeds[state.seed];
      const aclP = curSeed ? curSeed.acl_bo.bsf[tIdx] : BENCH.mean_curves.acl_bo.mean[tIdx];
      const deP  = curSeed ? curSeed.de.bsf[tIdx]     : BENCH.mean_curves.de.mean[tIdx];
      const rndP = curSeed ? curSeed.random.bsf[tIdx] : BENCH.mean_curves.random.mean[tIdx];
      $("#story-footer-readout").innerHTML = `Try <strong>#${state.storyEval}</strong> · ACL-BO: <strong class="text-amber">${aclP ? aclP.toFixed(3) + " mW" : "Warmup..."}</strong> · DE: <strong>${deP ? deP.toFixed(3) + " mW" : "—"}</strong> · Random: <strong>${rndP ? rndP.toFixed(3) + " mW" : "—"}</strong>`;
    } else if (state.storyStep === 2) {
      const sx = (p) => pad.l + ((p - 0.55) / 0.5) * pw;
      const sy = (g) => pad.t + ph - ((g - 58) / 18) * ph;
      ctx.fillStyle = "rgba(52, 211, 153, 0.09)";
      ctx.fillRect(sx(0.55), sy(76), sx(1.0) - sx(0.55), sy(60) - sy(76));

      SKY.feasible_designs.forEach((d) => {
        ctx.fillStyle = "rgba(148, 163, 184, 0.45)";
        ctx.beginPath(); ctx.arc(sx(d.power_mw), sy(d.gain_db), 2.8, 0, Math.PI * 2); ctx.fill();
      });
      const sKey = state.seed === "all" ? "20" : state.seed;
      if (state.storyShowBaselines) {
        BENCH.seeds[sKey].de.feasible_designs.forEach((d) => {
          ctx.fillStyle = "rgba(96, 165, 250, 0.8)";
          ctx.beginPath(); ctx.arc(sx(d.power_mw), sy(d.gain_db), 3.8, 0, Math.PI * 2); ctx.fill();
        });
      }
      BENCH.seeds[sKey].acl_bo.feasible_designs.forEach((d) => {
        ctx.fillStyle = d.is_winner ? "#34D399" : "#FCA311";
        ctx.beginPath(); ctx.arc(sx(d.power_mw), sy(d.gain_db), d.is_winner ? 6.5 : 4.2, 0, Math.PI * 2); ctx.fill();
      });
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx(BENCH.winner.power_mw), sy(BENCH.winner.gain_db), 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#34D399";
      ctx.font = "600 11px 'JetBrains Mono', monospace";
      ctx.fillText("0.619 mW Winner", sx(BENCH.winner.power_mw) + 12, sy(BENCH.winner.gain_db) + 4);
      drawAxes(ctx, w, h, pad, "DC Power (mW)", "DC Gain (dB)", "0.55", "1.05", "58", "76");
      $("#story-footer-readout").innerHTML = `ACL-BO: <strong class="text-emerald">0.619 mW</strong> vs. Lowest Real SPICE: <strong class="text-amber">0.8476 mW</strong> (-27.0% further savings)`;
    } else {
      const winner = BENCH.winner;
      const barH = 22, gap = 11, leftX = 118, maxW = w - 200;
      ctx.font = "600 11.5px 'JetBrains Mono', monospace";
      PARAM_KEYS.forEach((k, idx) => {
        const b = BOUNDS[k];
        const val = winner.params[k];
        const frac = (val - b.min) / (b.max - b.min);
        const y = 30 + idx * (barH + gap);
        ctx.fillStyle = "#E6E6E4";
        ctx.textAlign = "right";
        ctx.fillText(k, leftX - 14, y + 15);
        ctx.fillStyle = "#162542";
        ctx.fillRect(leftX, y, maxW, barH);
        const grad = ctx.createLinearGradient(leftX, 0, leftX + maxW * frac, 0);
        grad.addColorStop(0, "#FCA311");
        grad.addColorStop(1, "#34D399");
        ctx.fillStyle = grad;
        ctx.fillRect(leftX, y, Math.max(6, maxW * frac), barH);
        ctx.fillStyle = "#FFFFFF";
        ctx.textAlign = "left";
        ctx.fillText(`${val} ${b.unit}`, leftX + maxW + 10, y + 15);
      });
      ctx.textAlign = "left";
      ctx.fillStyle = "#93A6C7";
      ctx.fillText("Seed 20 #86 · 63.4 dB · 61.3 MHz · 61.4° PM · 0.619 mW", 22, h - 18);
      $("#story-footer-readout").innerHTML = `Seed 20 #86 Winner Anatomy · Ready for <strong class="text-amber">27-Corner PVT Sweep</strong> in Tab 04`;
    }
  }

  function drawAxes(ctx, w, h, pad, xLbl, yLbl, xMin, xMax, yMin, yMax) {
    ctx.strokeStyle = "rgba(148,179,224,0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, h - pad.b);
    ctx.lineTo(w - pad.r, h - pad.b);
    ctx.stroke();

    ctx.fillStyle = "#93A6C7";
    ctx.font = "11px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(xLbl, pad.l + (w - pad.l - pad.r) / 2, h - 10);
    ctx.textAlign = "left";
    ctx.fillText(xMin, pad.l, h - pad.b + 14);
    ctx.textAlign = "right";
    ctx.fillText(xMax, w - pad.r, h - pad.b + 14);
    ctx.fillText(yMax, pad.l - 7, pad.t + 8);
    ctx.fillText(yMin, pad.l - 7, h - pad.b);
    ctx.save();
    ctx.translate(15, pad.t + (h - pad.t - pad.b) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillText(yLbl, 0, 0);
    ctx.restore();
    ctx.textAlign = "left";
  }

  /* ==================== 7. TAB 02: CONVERGENCE, PARETO & M1-M4 ==================== */
  function drawConvergenceChart(ctx, w, h, maxEval, showBaselines = true) {
    const pad = { l: 54, r: 22, t: 22, b: 38 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const sx = (t) => pad.l + ((t - 1) / 199) * pw;
    const sy = (p) => pad.t + ph - ((p - 0.58) / 0.44) * ph;

    [0.6, 0.7, 0.8, 0.9, 1.0].forEach((val) => {
      ctx.strokeStyle = "rgba(148,179,224,0.1)";
      ctx.beginPath(); ctx.moveTo(pad.l, sy(val)); ctx.lineTo(w - pad.r, sy(val)); ctx.stroke();
    });

    ctx.strokeStyle = "rgba(252, 163, 17, 0.45)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(sx(20), pad.t); ctx.lineTo(sx(20), h - pad.b); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#FCA311";
    ctx.font = "10.5px 'JetBrains Mono', monospace";
    ctx.fillText("Try 20: GP Start", sx(20) + 6, pad.t + 12);

    const series = [
      { key: "random", color: "#94A3B8", fill: "rgba(148,163,184,0.12)", show: showBaselines },
      { key: "de",     color: "#60A5FA", fill: "rgba(96,165,250,0.13)",  show: showBaselines },
      { key: "acl_bo", color: "#FCA311", fill: "rgba(252,163,17,0.16)",  show: true }
    ];

    series.forEach((sr) => {
      if (!sr.show) return;
      if (state.seed === "all") {
        const m = BENCH.mean_curves[sr.key].mean;
        const sd = BENCH.mean_curves[sr.key].sd;
        ctx.fillStyle = sr.fill;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < maxEval; i++) {
          if (m[i] === null) continue;
          const x = sx(i + 1), y = sy(Math.min(1.01, m[i] + sd[i]));
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        for (let i = maxEval - 1; i >= 0; i--) {
          if (m[i] === null) continue;
          ctx.lineTo(sx(i + 1), sy(Math.max(0.58, m[i] - sd[i])));
        }
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = sr.color;
        ctx.lineWidth = sr.key === "acl_bo" ? 2.6 : 1.8;
        ctx.beginPath();
        started = false;
        for (let i = 0; i < maxEval; i++) {
          if (m[i] === null) continue;
          const x = sx(i + 1), y = sy(m[i]);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        const bsf = BENCH.seeds[state.seed][sr.key].bsf;
        ctx.strokeStyle = sr.color;
        ctx.lineWidth = sr.key === "acl_bo" ? 2.6 : 1.8;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < maxEval; i++) {
          if (bsf[i] === null) continue;
          const x = sx(i + 1), y = sy(bsf[i]);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    });

    drawAxes(ctx, w, h, pad, "Evaluation Number (1–200)", "Best Power (mW)", "1", "200", "0.58", "1.02");
  }

  function renderConvergenceCanvas() {
    const canvas = $("#bench-conv-canvas");
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);
    drawConvergenceChart(ctx, w, h, state.benchEval, true);
  }

  function renderParetoCanvas() {
    const canvas = $("#bench-pareto-canvas");
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);

    const yKey = state.paretoY;
    const yCfg = {
      gain_db: { min: 45, max: 78, thresh: 60, lbl: "DC Gain (dB)" },
      pm_deg:  { min: 40, max: 78, thresh: 60, lbl: "Phase Margin (°)" },
      gbw_mhz: { min: 30, max: 82, thresh: 50, lbl: "GBW (MHz)" }
    }[yKey];

    const pad = { l: 54, r: 20, t: 18, b: 36 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const sx = (p) => pad.l + ((p - 0.55) / 0.75) * pw;
    const sy = (v) => pad.t + ph - ((v - yCfg.min) / (yCfg.max - yCfg.min)) * ph;

    ctx.fillStyle = "rgba(52, 211, 153, 0.09)";
    ctx.fillRect(sx(0.55), sy(yCfg.max), sx(1.0) - sx(0.55), sy(yCfg.thresh) - sy(yCfg.max));

    BENCH.infeasible_cloud.forEach((pt) => {
      if (pt.power_mw < 0.55 || pt.power_mw > 1.3) return;
      ctx.fillStyle = "rgba(148, 163, 184, 0.25)";
      ctx.beginPath(); ctx.arc(sx(pt.power_mw), sy(pt[yKey]), 2.2, 0, Math.PI * 2); ctx.fill();
    });

    const hitList = [];
    const seedsToPlot = state.seed === "all" ? BENCH.meta.seeds.map(String) : [state.seed];
    const colors = { random: "#94A3B8", de: "#60A5FA", acl_bo: "#FCA311" };

    seedsToPlot.forEach((s) => {
      ["random", "de", "acl_bo"].forEach((algo) => {
        BENCH.seeds[s][algo].feasible_designs.forEach((d) => {
          const cx = sx(d.power_mw), cy = sy(d[yKey]);
          const r = d.is_winner ? 6.5 : 4;
          ctx.fillStyle = d.is_winner ? "#34D399" : colors[algo];
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
          if (d.is_winner) {
            ctx.strokeStyle = "#FFFFFF"; ctx.lineWidth = 1.8; ctx.stroke();
          }
          hitList.push({ x: cx, y: cy, r: r + 5, design: d });
        });
      });
    });

    state.paretoHitPoints = hitList;
    drawAxes(ctx, w, h, pad, "DC Power (mW)", yCfg.lbl, "0.55", "1.30", String(yCfg.min), String(yCfg.max));
  }

  function populateBenchmarkTables() {
    $("#m1-m4-tbody").innerHTML = BENCH.metrics_m1_m4.map((row) => `
      <tr class="${row.key === "acl_bo" ? "row-highlight" : ""}">
        <td>${row.algo}</td>
        <td>${row.m1_mean}</td>
        <td class="${row.key === "acl_bo" ? "text-amber" : ""}">${row.m1_best}</td>
        <td>${row.m2_reliability}</td>
        <td>${row.m2_hits}</td>
        <td>${row.m3_first}</td>
        <td class="${row.key === "acl_bo" ? "text-emerald" : ""}">${row.m4_delta}</td>
      </tr>
    `).join("");

    const topDesigns = [
      BENCH.winner,
      BENCH.seeds["40"].acl_bo.feasible_designs[0],
      BENCH.seeds["10"].acl_bo.feasible_designs[0],
      BENCH.seeds["50"].acl_bo.feasible_designs[0],
      BENCH.seeds["20"].de.feasible_designs[0],
      SKY.feasible_designs[0],
      SKY.feasible_designs[1]
    ];
    $("#bench-quick-list").innerHTML = topDesigns.map((d, idx) => `
      <button class="quick-item" data-qidx="${idx}" type="button">
        <div>
          <span class="qi-title">${d.title || d.id}</span>
          <span class="qi-sub">Gain ${d.gain_db} dB · GBW ${d.gbw_mhz} MHz · PM ${d.pm_deg}°</span>
        </div>
        <span class="qi-pwr">${Number(d.power_mw).toFixed(3)} mW</span>
      </button>
    `).join("");

    $$("#bench-quick-list .quick-item").forEach((btn) => {
      btn.addEventListener("click", () => openInspector(topDesigns[Number(btn.dataset.qidx)]));
    });
  }

  /* ==================== 8. TAB 03: SKY130 6K LIBRARY ==================== */
  function renderSkyScatter() {
    const canvas = $("#sky-scatter-canvas");
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);

    const yKey = state.skyY;
    const yCfg = {
      gain_db: { min: 20, max: 80, thresh: 60, lbl: "DC Gain (dB)" },
      pm_deg:  { min: 15, max: 84, thresh: 60, lbl: "Phase Margin (°)" },
      gbw_mhz: { min: 10, max: 105, thresh: 50, lbl: "GBW (MHz)" }
    }[yKey];

    const pad = { l: 54, r: 22, t: 20, b: 38 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    const sx = (p) => pad.l + ((p - 0.15) / 2.25) * pw;
    const sy = (v) => pad.t + ph - ((v - yCfg.min) / (yCfg.max - yCfg.min)) * ph;

    ctx.fillStyle = "rgba(52, 211, 153, 0.11)";
    ctx.fillRect(sx(0.15), sy(yCfg.max), sx(1.0) - sx(0.15), sy(yCfg.thresh) - sy(yCfg.max));
    ctx.strokeStyle = "rgba(52, 211, 153, 0.45)";
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(sx(0.15), sy(yCfg.max), sx(1.0) - sx(0.15), sy(yCfg.thresh) - sy(yCfg.max));
    ctx.setLineDash([]);

    SKY.infeasible_cloud.forEach((pt) => {
      ctx.fillStyle = pt.broad ? "rgba(248, 113, 113, 0.25)" : "rgba(148, 163, 184, 0.28)";
      ctx.beginPath(); ctx.arc(sx(pt.power_mw), sy(pt[yKey]), 2.2, 0, Math.PI * 2); ctx.fill();
    });

    const hitPoints = [];
    SKY.feasible_designs.forEach((d) => {
      const cx = sx(d.power_mw), cy = sy(d[yKey]);
      ctx.fillStyle = d.in_good ? "#FCA311" : "rgba(252, 163, 17, 0.55)";
      ctx.beginPath(); ctx.arc(cx, cy, d.in_good ? 4.1 : 3.1, 0, Math.PI * 2); ctx.fill();
      if (d.id === "SKY-001") {
        ctx.strokeStyle = "#34D399"; ctx.lineWidth = 2; ctx.stroke();
      }
      hitPoints.push({ x: cx, y: cy, r: 8, design: d });
    });

    state.skyHitPoints = hitPoints;
    drawAxes(ctx, w, h, pad, "DC Power (mW)", yCfg.lbl, "0.15", "2.40", String(yCfg.min), String(yCfg.max));
  }

  function renderSkyTable() {
    let list = SKY.feasible_designs.slice();
    if (state.skyFilter === "good") list = list.filter((d) => d.in_good);
    if (state.skySearch.trim()) {
      const q = state.skySearch.trim().toLowerCase();
      list = list.filter((d) => d.id.toLowerCase().includes(q) || String(d.run_id).includes(q));
    }
    const sorters = {
      power_asc: (a, b) => a.power_mw - b.power_mw,
      gain_desc: (a, b) => b.gain_db - a.gain_db,
      pm_desc:   (a, b) => b.pm_deg - a.pm_deg,
      gbw_desc:  (a, b) => b.gbw_mhz - a.gbw_mhz
    };
    list.sort(sorters[state.skySort]);

    $("#sky-tbody").innerHTML = list.map((d) => `
      <tr data-sky-id="${d.id}">
        <td class="text-amber"><strong>${d.id}</strong></td>
        <td>#${d.run_id}</td>
        <td><span class="stat-chip ${d.in_good ? "emerald" : ""}">${d.source}</span></td>
        <td><strong>${d.power_mw.toFixed(4)}</strong></td>
        <td>${d.gain_db.toFixed(2)}</td>
        <td>${d.gbw_mhz.toFixed(2)}</td>
        <td>${d.pm_deg.toFixed(2)}°</td>
        <td class="text-muted">${d.params.W12} / ${d.params.W6} / ${d.params.Cc}pF</td>
      </tr>
    `).join("");

    $$("#sky-tbody tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        const found = SKY.feasible_designs.find((x) => x.id === tr.dataset.skyId);
        if (found) openInspector(found);
      });
    });
  }

  /* ==================== 9. TAB 04: PLAYGROUND, 27-CORNER PVT & SOURCE ==================== */
  function buildPlaygroundSliders() {
    $("#pg-sliders").innerHTML = PARAM_KEYS.map((k) => {
      const b = BOUNDS[k];
      const v = state.playgroundParams[k];
      return `
        <div class="slider-box">
          <div class="slider-top">
            <span class="slider-name">${k} · ${b.label}</span>
            <span class="slider-val" id="pg-val-${k}">${v} ${b.unit}</span>
          </div>
          <input type="range" id="pg-in-${k}" min="${b.min}" max="${b.max}" step="${b.step}" value="${v}" data-param="${k}" />
          <div class="slider-bounds"><span>${b.min} ${b.unit}</span><span>${b.max} ${b.unit}</span></div>
        </div>
      `;
    }).join("");

    $$("#pg-sliders input[type='range']").forEach((inp) => {
      inp.addEventListener("input", () => {
        const k = inp.dataset.param;
        state.playgroundParams[k] = Number(inp.value);
        $(`#pg-val-${k}`).textContent = `${state.playgroundParams[k]} ${BOUNDS[k].unit}`;
        renderPlaygroundOutputs();
      });
    });
  }

  function syncPlaygroundSliders(params) {
    state.playgroundParams = Object.assign({}, params);
    PARAM_KEYS.forEach((k) => {
      const inp = $(`#pg-in-${k}`);
      if (inp) inp.value = params[k];
      const lbl = $(`#pg-val-${k}`);
      if (lbl) lbl.textContent = `${params[k]} ${BOUNDS[k].unit}`;
    });
    renderPlaygroundOutputs();
  }

  function renderPlaygroundOutputs() {
    const r = evaluateOTA(state.playgroundParams, "tt", 27.0, 1.8);
    const passCnt = [r.gain_db >= 60, r.gbw_mhz >= 50, r.pm_deg >= 60, r.power_mw <= 1.0].filter(Boolean).length;

    const banner = $("#pg-verdict");
    banner.className = `verdict-banner ${r.passed ? "pass" : "fail"}`;
    $("#pg-verdict-title").textContent = r.passed
      ? "PASS — ALL 4 SKY130 SPECS SATISFIED"
      : `FAIL — ${4 - passCnt} SPEC CONSTRAINT${4 - passCnt > 1 ? "S" : ""} VIOLATED`;
    const badge = $("#pg-verdict-badge");
    badge.className = r.passed ? "badge-pass" : "badge-fail";
    badge.textContent = `${passCnt} / 4 PASS`;

    const cards = [
      { n: "DC Gain", v: `${r.gain_db} dB`, req: "≥ 60 dB", ok: r.gain_db >= 60 },
      { n: "GBW", v: `${r.gbw_mhz} MHz`, req: "≥ 50 MHz", ok: r.gbw_mhz >= 50 },
      { n: "Phase Margin", v: `${r.pm_deg}°`, req: "≥ 60°", ok: r.pm_deg >= 60 },
      { n: "DC Power", v: `${r.power_mw.toFixed(4)} mW`, req: "≤ 1.0 mW", ok: r.power_mw <= 1.0 }
    ];
    $("#pg-spec-cards").innerHTML = cards.map((c) => `
      <div class="spec-tile ${c.ok ? "pass" : "fail"}">
        <div class="st-top"><span>${c.n}</span><span class="${c.ok ? "text-emerald" : "text-coral"}">${c.ok ? "PASS" : "FAIL"}</span></div>
        <div class="st-val">${c.v}</div>
        <div class="st-req">Target ${c.req}</div>
      </div>
    `).join("");

    $("#bode-poles-readout").textContent = `f_p2 = ${r.f_p2_mhz} MHz · f_z1 = ${r.f_z1_mhz} MHz`;
    renderBodeCanvas(r);
    renderPVTMatrix();
  }

  function renderBodeCanvas(res) {
    const canvas = $("#pg-bode-canvas");
    if (!canvas) return;
    const { ctx, w, h } = setupHiDPI(canvas);
    ctx.clearRect(0, 0, w, h);

    const fDom = (res.gbw_mhz * 1e6) / Math.pow(10, res.gain_db / 20);
    const fP2 = res.f_p2_mhz * 1e6;
    const sx = (dec) => 16 + ((dec - 3) / 6) * (w - 32);
    const sy = (db) => 14 + (1 - (db + 20) / 110) * (h - 28);

    ctx.strokeStyle = "rgba(52, 211, 153, 0.35)";
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(16, sy(0)); ctx.lineTo(w - 16, sy(0)); ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = "#FCA311";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const dec = 3 + (i / 80) * 6;
      const f = Math.pow(10, dec);
      const mag = res.gain_db - 10 * Math.log10(1 + Math.pow(f / Math.max(fDom, 1), 2)) - 10 * Math.log10(1 + Math.pow(f / Math.max(fP2, 1), 2));
      const x = sx(dec), y = Math.max(8, Math.min(h - 8, sy(mag)));
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = "#93A6C7";
    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.fillText("1 kHz", 16, h - 4);
    ctx.fillText("1 MHz", sx(6) - 14, h - 4);
    ctx.fillText("1 GHz", w - 46, h - 4);
    ctx.fillStyle = "#34D399";
    ctx.fillText("0 dB", 20, sy(0) - 4);
  }

  function renderPVTMatrix() {
    const corners = ["tt", "ss", "ff"];
    const temps = [-40, 27, 125];
    const vdds = [1.62, 1.8, 1.98];
    let passCount = 0;
    const cellData = [];

    $("#pvt-matrix-grid").innerHTML = corners.map((c) => {
      const cellsHtml = temps.map((temp) =>
        vdds.map((vdd) => {
          const r = evaluateOTA(state.playgroundParams, c, temp, vdd);
          if (r.passed) passCount++;
          const isNom = c === "tt" && temp === 27 && vdd === 1.8;
          const idx = cellData.length;
          cellData.push({ corner: c, temp, vdd, isNom, r });
          return `
            <button class="pvt-cell ${r.passed ? "pass" : "fail"} ${isNom ? "nominal" : ""}" data-pvt="${idx}" type="button">
              <span class="pvt-c-lbl">${temp}°C · ${vdd.toFixed(2)}V</span>
              <span class="pvt-c-pwr">${r.power_mw.toFixed(3)} mW</span>
              <span class="pvt-c-st ${r.passed ? "text-emerald" : "text-coral"}">${isNom ? "NOMINAL · " : ""}${r.passed ? "PASS" : "FAIL"}</span>
            </button>
          `;
        }).join("")
      ).join("");
      return `
        <div class="pvt-process-col">
          <div class="pvt-proc-title">PROCESS: ${c.toUpperCase()} (${c === "tt" ? "Typical-Typical" : c === "ss" ? "Slow-Slow" : "Fast-Fast"})</div>
          <div class="pvt-cells">${cellsHtml}</div>
        </div>
      `;
    }).join("");

    const sumBadge = $("#pvt-summary-badge");
    sumBadge.className = passCount >= 18 ? "badge-pass" : "badge-fail";
    sumBadge.textContent = `${passCount} / 27 Corners Pass (${((passCount / 27) * 100).toFixed(0)}%)`;

    $$("#pvt-matrix-grid .pvt-cell").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = cellData[Number(btn.dataset.pvt)];
        $("#pvt-detail-bar").innerHTML =
          `<strong class="text-amber">${d.corner.toUpperCase()} / ${d.temp}°C / ${d.vdd.toFixed(2)}V${d.isNom ? " (NOMINAL)" : ""}</strong> — ` +
          `Gain: <strong>${d.r.gain_db} dB</strong> · GBW: <strong>${d.r.gbw_mhz} MHz</strong> · PM: <strong>${d.r.pm_deg}°</strong> · Power: <strong>${d.r.power_mw.toFixed(4)} mW</strong> ` +
          `(<span class="${d.r.passed ? "text-emerald" : "text-coral"}">${d.r.passed ? "PASS" : "FAIL"}</span>)`;
      });
    });
  }

  function highlightPython(code) {
    const esc = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return esc
      .replace(/(#.*)$/gm, '<span class="tok-com">$1</span>')
      .replace(/("""[\s\S]*?"""|"[^"\n]*"|'[^'\n]*')/g, '<span class="tok-str">$1</span>')
      .replace(/\b(def|return|import|from|as|for|in|if|else|elif|try|finally|with|and|or|not|None|True|False|lambda)\b/g, '<span class="tok-kw">$1</span>')
      .replace(/\b(\d+\.?\d*(?:e[-+]?\d+)?)\b/g, '<span class="tok-num">$1</span>');
  }

  function initSourceCodeViewer() {
    $("#code-file-tabs").innerHTML = SOURCES.map((f, i) => `
      <button class="code-tab ${i === 0 ? "active" : ""}" data-cidx="${i}" type="button">${f.filename}</button>
    `).join("");

    function showFile(idx) {
      state.activeCodeIdx = idx;
      const f = SOURCES[idx];
      $$(".code-tab").forEach((b) => b.classList.toggle("active", Number(b.dataset.cidx) === idx));
      $("#code-explanation").innerHTML = `<strong class="text-amber">${f.filename} (${f.badge}):</strong> ${f.summary}`;
      $("#code-block").innerHTML = highlightPython(f.code);
    }

    $$(".code-tab").forEach((b) => b.addEventListener("click", () => showFile(Number(b.dataset.cidx))));
    $("#copy-source-btn").addEventListener("click", () => {
      const f = SOURCES[state.activeCodeIdx];
      navigator.clipboard?.writeText(f.code).then(() => showToast(`Copied ${f.filename} to clipboard`));
    });
    showFile(0);
  }

  /* ==================== 10. INTERACTIVE CANVAS CLICK & HOVER BINDINGS ==================== */
  function attachScatterInteraction(canvasId, tooltipId, getPoints) {
    const canvas = $(canvasId);
    const tip = $(tooltipId);
    if (!canvas || !tip) return;

    function findNearest(e) {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      let best = null, bestD = 16;
      getPoints().forEach((pt) => {
        const dist = Math.hypot(pt.x - mx, pt.y - my);
        if (dist < bestD) { bestD = dist; best = pt; }
      });
      return { best, mx, my };
    }

    canvas.addEventListener("mousemove", (e) => {
      const { best, mx, my } = findNearest(e);
      if (best) {
        canvas.style.cursor = "pointer";
        const d = best.design;
        tip.innerHTML = `<strong>${d.title || d.id}</strong><br>Power: ${Number(d.power_mw).toFixed(4)} mW · Gain: ${d.gain_db} dB<br>GBW: ${d.gbw_mhz} MHz · PM: ${d.pm_deg}°`;
        tip.style.left = `${Math.min(canvas.clientWidth - 210, mx + 12)}px`;
        tip.style.top = `${Math.max(8, my - 46)}px`;
        tip.classList.remove("hidden");
      } else {
        canvas.style.cursor = "default";
        tip.classList.add("hidden");
      }
    });
    canvas.addEventListener("mouseleave", () => tip.classList.add("hidden"));
    canvas.addEventListener("click", (e) => {
      const { best } = findNearest(e);
      if (best) openInspector(best.design);
    });
  }

  /* ==================== 11. EVENT WIRING & BOOTSTRAP ==================== */
  function wireEvents() {
    $$("[data-nav-tab]").forEach((el) => el.addEventListener("click", () => openExploreTab(el.dataset.navTab)));
    $("#back-home-btn").addEventListener("click", goHome);
    $$(".tab-btn").forEach((b) => b.addEventListener("click", () => openExploreTab(b.dataset.tab)));

    $("#hero-winner-pill").addEventListener("click", () => openInspector(BENCH.winner));
    $("#global-inspector-btn").addEventListener("click", () => openInspector(state.inspectorDesign));
    $("#story-inspect-winner").addEventListener("click", () => openInspector(BENCH.winner));
    $("#insp-close").addEventListener("click", closeInspector);
    $("#inspector-backdrop").addEventListener("click", closeInspector);
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeInspector(); });

    $("#insp-copy-btn").addEventListener("click", () => {
      const vec = JSON.stringify(state.inspectorDesign.params, null, 2);
      navigator.clipboard?.writeText(vec).then(() => showToast("Copied 8-parameter vector to clipboard"));
    });
    $("#insp-try-btn").addEventListener("click", () => {
      const params = state.inspectorDesign.params;
      closeInspector();
      openExploreTab("code");
      syncPlaygroundSliders(params);
      showToast("Loaded design into 8-Knob Playground");
    });

    $("#global-seed-select").addEventListener("change", (e) => {
      state.seed = e.target.value;
      renderActiveTab();
    });

    // Tab 01 Story Clicks, Prev/Next Buttons, Keyboard Arrows & Scroll Sync
    $$(".story-card").forEach((c) => c.addEventListener("click", () => setStoryStep(Number(c.dataset.step), true)));
    $$(".scene-pill[data-scene]").forEach((b) => b.addEventListener("click", () => setStoryStep(Number(b.dataset.scene), true)));
    $("#story-prev-btn")?.addEventListener("click", () => setStoryStep(state.storyStep - 1, true));
    $("#story-next-btn")?.addEventListener("click", () => setStoryStep(state.storyStep + 1, true));

    window.addEventListener("keydown", (e) => {
      if (state.view !== "explore" || state.tab !== "story") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        setStoryStep(state.storyStep + 1, true);
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        setStoryStep(state.storyStep - 1, true);
      }
    });

    window.addEventListener("scroll", () => {
      if (state.view !== "explore" || state.tab !== "story") return;
      if (Date.now() < state.storyScrollLockUntil) return;
      const mid = window.innerHeight * 0.42;
      let closest = state.storyStep, bestDist = Infinity;
      $$(".story-card").forEach((c) => {
        const r = c.getBoundingClientRect();
        const d = Math.abs(r.top + r.height * 0.35 - mid);
        if (d < bestDist) { bestDist = d; closest = Number(c.dataset.step); }
      });
      if (closest !== state.storyStep) setStoryStep(closest, false);
    }, { passive: true });

    // Story Scrubber & Play/Pause
    $("#story-scrubber").addEventListener("input", (e) => {
      state.storyEval = Number(e.target.value);
      $("#story-eval-readout").textContent = state.storyEval;
      if (state.storyStep !== 1) setStoryStep(1, false);
      else renderStoryCanvas();
    });
    $("#story-baselines-toggle").addEventListener("change", (e) => {
      state.storyShowBaselines = e.target.checked;
      renderStoryCanvas();
    });
    $("#story-play-btn").addEventListener("click", () => {
      state.storyPlaying = !state.storyPlaying;
      $("#story-play-btn").textContent = state.storyPlaying ? "⏸ Pause" : "▶ Play";
      if (state.storyPlaying) {
        if (state.storyStep !== 1) setStoryStep(1, false);
        if (state.storyEval >= 200) state.storyEval = 1;
        const tick = () => {
          if (!state.storyPlaying) return;
          state.storyEval = Math.min(200, state.storyEval + 3);
          $("#story-scrubber").value = state.storyEval;
          $("#story-eval-readout").textContent = state.storyEval;
          renderStoryCanvas();
          if (state.storyEval >= 200) {
            state.storyPlaying = false;
            $("#story-play-btn").textContent = "▶ Play";
          } else setTimeout(tick, 45);
        };
        tick();
      }
    });

    // Tab 02 Benchmark Scrubber, Play & Convergence Hover Tooltip
    $("#bench-scrubber").addEventListener("input", (e) => {
      state.benchEval = Number(e.target.value);
      $("#bench-eval-val").textContent = state.benchEval;
      renderConvergenceCanvas();
    });
    $("#bench-play-btn").addEventListener("click", () => {
      state.benchPlaying = !state.benchPlaying;
      $("#bench-play-btn").textContent = state.benchPlaying ? "⏸ Pause Race" : "▶ Play Race";
      if (state.benchPlaying) {
        if (state.benchEval >= 200) state.benchEval = 1;
        const tick = () => {
          if (!state.benchPlaying) return;
          state.benchEval = Math.min(200, state.benchEval + 3);
          $("#bench-scrubber").value = state.benchEval;
          $("#bench-eval-val").textContent = state.benchEval;
          renderConvergenceCanvas();
          if (state.benchEval >= 200) {
            state.benchPlaying = false;
            $("#bench-play-btn").textContent = "▶ Play Race";
          } else setTimeout(tick, 42);
        };
        tick();
      }
    });
    $("#pareto-y-select").addEventListener("change", (e) => {
      state.paretoY = e.target.value;
      renderParetoCanvas();
    });

    const convCanvas = $("#bench-conv-canvas");
    const convTip = $("#conv-tooltip");
    convCanvas.addEventListener("mousemove", (e) => {
      const rect = convCanvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const t = Math.max(1, Math.min(200, Math.round(1 + ((mx - 54) / (rect.width - 76)) * 199)));
      const src = state.seed === "all" ? null : BENCH.seeds[state.seed];
      const acl = src ? src.acl_bo.bsf[t - 1] : BENCH.mean_curves.acl_bo.mean[t - 1];
      const de  = src ? src.de.bsf[t - 1]     : BENCH.mean_curves.de.mean[t - 1];
      const rnd = src ? src.random.bsf[t - 1] : BENCH.mean_curves.random.mean[t - 1];
      convTip.innerHTML = `<strong>Eval #${t}</strong><br><span class="text-amber">ACL-BO:</span> ${acl ? acl.toFixed(3) + " mW" : "—"}<br>DE: ${de ? de.toFixed(3) + " mW" : "—"}<br>Random: ${rnd ? rnd.toFixed(3) + " mW" : "—"}`;
      convTip.style.left = `${Math.min(rect.width - 155, Math.max(12, mx + 12))}px`;
      convTip.style.top = "14px";
      convTip.classList.remove("hidden");
    });
    convCanvas.addEventListener("mouseleave", () => convTip.classList.add("hidden"));

    attachScatterInteraction("#bench-pareto-canvas", "#pareto-tooltip", () => state.paretoHitPoints);
    attachScatterInteraction("#sky-scatter-canvas", "#sky-tooltip", () => state.skyHitPoints);

    // Tab 03 SKY130 Controls
    $$("#sky-y-buttons button").forEach((b) => {
      b.addEventListener("click", () => {
        state.skyY = b.dataset.y;
        $$("#sky-y-buttons button").forEach((x) => x.classList.toggle("active", x === b));
        renderSkyScatter();
      });
    });
    $$("#sky-filter-buttons button").forEach((b) => {
      b.addEventListener("click", () => {
        state.skyFilter = b.dataset.filter;
        $$("#sky-filter-buttons button").forEach((x) => x.classList.toggle("active", x === b));
        renderSkyTable();
      });
    });
    $("#sky-sort").addEventListener("change", (e) => { state.skySort = e.target.value; renderSkyTable(); });
    $("#sky-search").addEventListener("input", (e) => { state.skySearch = e.target.value; renderSkyTable(); });

    // Tab 04 Playground Presets
    $("#pg-load-winner").addEventListener("click", () => {
      syncPlaygroundSliders(BENCH.winner.params);
      showToast("Loaded ACL-BO Seed 20 #86 Winner (0.619 mW)");
    });
    $("#pg-load-spice").addEventListener("click", () => {
      syncPlaygroundSliders(SKY.feasible_designs[0].params);
      showToast("Loaded Best Real SKY130 SPICE Design (0.8476 mW)");
    });
    $("#pg-random").addEventListener("click", () => {
      const randP = {};
      PARAM_KEYS.forEach((k) => {
        const b = BOUNDS[k];
        const raw = b.min + Math.random() * (b.max - b.min);
        randP[k] = Math.round(Math.round(raw / b.step) * b.step * 1000) / 1000;
      });
      syncPlaygroundSliders(randP);
      showToast("Generated Random 8-Knob Guess");
    });
    $("#pg-inspect-btn").addEventListener("click", () => {
      const r = evaluateOTA(state.playgroundParams);
      openInspector({
        id: "PLAYGROUND",
        title: "Live Playground Circuit",
        source: "mock_spice.py",
        params: Object.assign({}, state.playgroundParams),
        ...r
      });
    });

    window.addEventListener("resize", () => {
      if (state.view === "explore") {
        updateTabGlider();
        renderActiveTab();
      }
    });
  }

  // Initialize App
  initHomeVisuals();
  populateBenchmarkTables();
  renderSkyTable();
  buildPlaygroundSliders();
  renderPlaygroundOutputs();
  initSourceCodeViewer();
  wireEvents();
})();