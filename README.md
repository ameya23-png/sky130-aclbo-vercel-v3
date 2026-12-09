# ACL-BO / SKY130 — Automated Analog Circuit Sizing Lab

Zero-build static web application showcasing **Active Constraint-Learning Bayesian Optimization (ACL-BO)** for automated sizing of a **SkyWater 130nm (SKY130) Two-Stage Miller OTA** ($V_{DD} = 1.8\text{ V}$, $C_L = 5.0\text{ pF}$, `tt`, $27^\circ\text{C}$).

## Quick Start
* **Local (`file://`):** Open `index.html` directly in any modern browser — all benchmark traces, SKY130 6K datasets, and Python source files are embedded as JS globals under `data/`.
* **Vercel Deployment:** Push the repository with all files at the top level and leave Vercel's **Root Directory** setting **blank** so `index.html` is served from root.

## Included Views & Modules
* **Home (`#home-view`):** Interactive circuit-trace canvas, 3D-tilt Two-Stage Miller OTA SVG schematic with animated electron packets, live AC small-signal & cEI oscilloscope strip, and clickable Seed 20 #86 (`0.619 mW`) winner pill.
* **`01 EL Story`:** 4-step guided scrollytelling with sticky visual stage (`position: sticky; top: 72px;`), eval scrubber, Play/Pause race, and programmatic scroll lock.
* **`02 Benchmarks`:** 5-seed × 200-evaluation convergence race (±1 SD bands, Try 20 GP marker), clickable Pareto scatter, top feasible quick list, and formal M1–M4 table.
* **`03 6K Library`:** Real SKY130 NGSPICE design-space explorer (`0 / 3,000` broad LHS, `148 / 6,000` feasible, `0.8476 mW` lowest real SPICE power, `50 / 50` curated `good_designs.csv`).
* **`04 Code & Try It`:** Live 8-knob `mock_spice.py` OTA playground with live Bode plot, interactive 27-corner PVT matrix, and 6-file syntax-highlighted Python source viewer.
* **Slide-Over Circuit Inspector (`#inspector-drawer`):** Inspects 4 electrical specs and 8 normalized transistor knobs with **Copy 8-Param Vector** and **Try in Playground**.