const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");

// ─── Utilidades ───────────────────────────────────────────────
function runWithMetrics(cmd) {
  const start = process.hrtime.bigint();
  try {
    const output = execSync(cmd, {
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 50 * 1024 * 1024,
    });
    const end = process.hrtime.bigint();
    return {
      timeMs: Number(end - start) / 1e6,
      success: true,
      stdout: output.toString(),
      stderr: "",
      exitCode: 0,
    };
  } catch (err) {
    const end = process.hrtime.bigint();
    return {
      timeMs: Number(end - start) / 1e6,
      success: false,
      stdout: err.stdout ? err.stdout.toString() : "",
      stderr: err.stderr ? err.stderr.toString() : "",
      exitCode: err.status || 1,
    };
  }
}

function getDirectorySizeBytes(dirPath) {
  let total = 0;
  try {
    const items = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        total += getDirectorySizeBytes(fullPath);
      } else {
        total += fs.statSync(fullPath).size;
      }
    }
  } catch { return 0; }
  return total;
}

function getFullInstallSize(pkgName) {
  const nodeModules = path.join(__dirname, "..", "node_modules");
  const pkgJson = path.join(nodeModules, pkgName, "package.json");
  let deps = [];
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJson, "utf-8"));
    deps = Object.keys(pkg.dependencies || {});
  } catch {}

  let total = getDirectorySizeBytes(path.join(nodeModules, pkgName));
  const counted = new Set([pkgName]);
  const queue = [...deps];

  while (queue.length > 0) {
    const dep = queue.shift();
    if (counted.has(dep)) continue;
    counted.add(dep);
    const depDir = path.join(nodeModules, dep);
    total += getDirectorySizeBytes(depDir);
    try {
      const depPkg = JSON.parse(fs.readFileSync(path.join(depDir, "package.json"), "utf-8"));
      for (const sub of Object.keys(depPkg.dependencies || {})) {
        if (!counted.has(sub)) queue.push(sub);
      }
    } catch {}
  }
  return { bytes: total, packages: counted.size };
}

function countDeps(pkgPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    return Object.keys(pkg.dependencies || {}).length;
  } catch { return 0; }
}

function median(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stddev(arr) {
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, v) => s + (v - avg) ** 2, 0) / arr.length);
}

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    client.get(url, { headers: { "User-Agent": "benchmark-bb" } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve(null); }
      });
    }).on("error", () => resolve(null));
  });
}

function normalize(value, min, max, lowerIsBetter = true) {
  if (max === min) return 100;
  const ratio = (value - min) / (max - min);
  return lowerIsBetter ? (1 - ratio) * 100 : ratio * 100;
}

// ─── Configuracion ────────────────────────────────────────────
const RUNS = parseInt(process.argv[2]) || 3;

const runners = [
  {
    name: "Jest",
    pkg: "jest",
    color: "#C63D14",
    cmdAll: "npx jest tests --maxWorkers=4",
    cmdType: (type) => `npx jest tests/${type} --maxWorkers=4`,
    cmdFail: "npx jest tests/__fail_test__ --maxWorkers=1",
    features: {
      typescript: true, esm: true, coverage: true, watch: true,
      mocking: true, snapshots: true, parallel: true,
      plugins: true, ciIntegration: true, htmlReporter: true,
    },
  },
  {
    name: "Vitest",
    pkg: "vitest",
    color: "#6E9F18",
    cmdAll: "npx vitest run tests",
    cmdType: (type) => `npx vitest run tests/${type}`,
    cmdFail: "npx vitest run tests/__fail_test__",
    features: {
      typescript: true, esm: true, coverage: true, watch: true,
      mocking: true, snapshots: true, parallel: true,
      plugins: true, ciIntegration: true, htmlReporter: true,
    },
  },
  {
    name: "Bugsbasters",
    pkg: "bugsbasters",
    color: "#2563EB",
    cmdAll: `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/**/*.test.js"`,
    cmdType: (type) => `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/${type}/**/*.test.js"`,
    cmdFail: `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/__fail_test__/**/*.test.js"`,
    features: {
      typescript: false, esm: false, coverage: true, watch: true,
      mocking: true, snapshots: true, parallel: true,
      plugins: false, ciIntegration: true, htmlReporter: true,
    },
  },
];

const FEATURE_LABELS = {
  typescript: "TypeScript nativo",
  esm: "ES Modules",
  coverage: "Code coverage",
  watch: "Watch mode",
  mocking: "Mocking/Spies",
  snapshots: "Snapshots",
  parallel: "Ejecucion paralela",
  plugins: "Ecosistema de plugins",
  ciIntegration: "Integracion CI",
  htmlReporter: "Reporter HTML",
};

// ─── MAIN (async) ─────────────────────────────────────────────
(async () => {
  console.log("=== BENCHMARK DE TEST RUNNERS ===\n");
  console.log(`Iteraciones: ${RUNS} | ${process.platform} | Node ${process.version}\n`);

  // 1. Ecosistema
  console.log("[1/6] Metricas de ecosistema...");
  const ecosystemMetrics = runners.map((r) => {
    const pkgDir = path.join(__dirname, "..", "node_modules", r.pkg);
    const pkgJson = path.join(pkgDir, "package.json");
    const directDeps = countDeps(pkgJson);
    const install = getFullInstallSize(r.pkg);
    let version = "?";
    try { version = JSON.parse(fs.readFileSync(pkgJson, "utf-8")).version; } catch {}
    return { runner: r.name, version, installSizeMB: (install.bytes / 1024 / 1024).toFixed(2), directDeps, totalPackages: install.packages };
  });
  console.table(ecosystemMetrics);

  // 2. npm registry (madurez)
  console.log("\n[2/6] Datos de npm (madurez del proyecto)...");
  const npmData = {};
  for (const r of runners) {
    console.log(`  ${r.name}...`);
    const data = await fetchJSON(`https://registry.npmjs.org/${r.pkg}`);
    const point = await fetchJSON(`https://api.npmjs.org/downloads/point/last-week/${r.pkg}`);

    if (data) {
      const times = data.time || {};
      const versions = Object.keys(data.versions || {});
      npmData[r.name] = {
        weeklyDownloads: (point && point.downloads) ? point.downloads : 0,
        totalVersions: versions.length,
        firstPublish: times.created ? times.created.split("T")[0] : "?",
        lastPublish: times.modified ? times.modified.split("T")[0] : "?",
        license: (data.versions && versions.length > 0) ? (data.versions[versions[versions.length - 1]].license || "?") : "?",
      };
    } else {
      npmData[r.name] = { weeklyDownloads: 0, totalVersions: 0, firstPublish: "?", lastPublish: "?", license: "?" };
    }
  }
  console.table(Object.entries(npmData).map(([k, v]) => ({ runner: k, ...v })));

  // 3. Cold start
  console.log("\n[3/6] Cold start...");
  const coldResults = runners.map((r) => {
    console.log(`  ${r.name}...`);
    const result = runWithMetrics(r.cmdAll);
    return { runner: r.name, timeMs: result.timeMs, success: result.success };
  });

  // 4. Rendimiento N iteraciones
  console.log(`\n[4/6] Rendimiento (${RUNS} ejecuciones)...`);
  const perfData = {};
  for (const runner of runners) {
    const times = [];
    console.log(`  ${runner.name}...`);
    for (let i = 0; i < RUNS; i++) {
      const result = runWithMetrics(runner.cmdAll);
      if (result.success) times.push(result.timeMs);
      process.stdout.write(`    Run ${i + 1}/${RUNS}: ${result.timeMs.toFixed(0)}ms ${result.success ? "OK" : "FAIL"}\n`);
    }
    perfData[runner.name] = {
      times, min: times.length ? Math.min(...times) : 0, max: times.length ? Math.max(...times) : 0,
      median: times.length ? median(times) : 0, avg: times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0,
      stddev: times.length > 1 ? stddev(times) : 0, successRate: times.length / RUNS,
    };
  }

  // 5. Escalabilidad por tipo
  console.log("\n[5/6] Escalabilidad por tipo...");
  const testTypes = ["trivial", "async", "heavy"];
  const availableTypes = testTypes.filter((t) => fs.existsSync(path.join(__dirname, "..", "tests", t)));
  const scaleData = {};

  for (const type of availableTypes) {
    const typeDir = path.join(__dirname, "..", "tests", type);
    const testCount = fs.readdirSync(typeDir).filter((f) => f.endsWith(".test.js")).length;
    scaleData[type] = { count: testCount, results: {} };
    for (const r of runners) {
      console.log(`  ${r.name} / ${type}...`);
      const result = runWithMetrics(r.cmdType(type));
      scaleData[type].results[r.name] = { timeMs: result.timeMs, msPerTest: result.timeMs / testCount, success: result.success };
    }
  }

  // 6. Deteccion de fallos
  console.log("\n[6/6] Deteccion de fallos...");
  const failTestDir = path.join(__dirname, "..", "tests", "__fail_test__");
  fs.mkdirSync(failTestDir, { recursive: true });
  fs.writeFileSync(path.join(failTestDir, "should_fail.test.js"), `test('this should fail', () => { expect(1).toBe(2) })\n`);

  const failResults = runners.map((r) => {
    const result = runWithMetrics(r.cmdFail);
    return { runner: r.name, detected: !result.success, exitCode: result.exitCode, timeMs: result.timeMs };
  });
  fs.rmSync(failTestDir, { recursive: true, force: true });

  // ─── Calcular scores ───────────────────────────────────────
  const allMedians = runners.map((r) => perfData[r.name].median);
  const allSizes = ecosystemMetrics.map((e) => parseFloat(e.installSizeMB));
  const allDeps = ecosystemMetrics.map((e) => e.totalPackages);
  const allCold = coldResults.map((c) => c.timeMs);
  const allDownloads = runners.map((r) => npmData[r.name].weeklyDownloads);
  const featureCounts = runners.map((r) => Object.values(r.features).filter(Boolean).length);

  const scores = runners.map((r) => {
    const perf = perfData[r.name];
    const eco = ecosystemMetrics.find((e) => e.runner === r.name);
    const fail = failResults.find((f) => f.runner === r.name);
    const cold = coldResults.find((c) => c.runner === r.name);
    const npm = npmData[r.name];
    const featureCount = Object.values(r.features).filter(Boolean).length;

    const velocidad = normalize(perf.median, Math.min(...allMedians), Math.max(...allMedians));
    const coldScore = normalize(cold.timeMs, Math.min(...allCold), Math.max(...allCold));
    const tamanio = normalize(parseFloat(eco.installSizeMB), Math.min(...allSizes), Math.max(...allSizes));
    const dependencias = normalize(eco.totalPackages, Math.min(...allDeps), Math.max(...allDeps));
    const fiabilidad = fail.detected ? 100 : 0;
    const estabilidad = perf.successRate * 100;
    const madurez = normalize(npm.weeklyDownloads, Math.min(...allDownloads), Math.max(...allDownloads), false);
    const features = normalize(featureCount, Math.min(...featureCounts), Math.max(...featureCounts), false);

    // Ponderacion balanceada
    const total =
      velocidad * 0.20 +
      coldScore * 0.05 +
      tamanio * 0.05 +
      dependencias * 0.05 +
      fiabilidad * 0.15 +
      estabilidad * 0.10 +
      madurez * 0.20 +
      features * 0.20;

    return {
      runner: r.name,
      velocidad: Math.round(velocidad),
      coldStart: Math.round(coldScore),
      tamanio: Math.round(tamanio),
      dependencias: Math.round(dependencias),
      fiabilidad: Math.round(fiabilidad),
      estabilidad: Math.round(estabilidad),
      madurez: Math.round(madurez),
      features: Math.round(features),
      total: Math.round(total),
    };
  });

  console.log("\n=== SCORECARD ===");
  console.table(scores);

  // ─── Generar HTML ───────────────────────────────────────────
  console.log("\nGenerando reporte HTML...");
  const meta = { date: new Date().toISOString(), platform: process.platform, node: process.version, runs: RUNS };

  function verdict(score) {
    if (score >= 80) return { text: "Excelente", cls: "verdict-excellent" };
    if (score >= 60) return { text: "Bueno", cls: "verdict-good" };
    if (score >= 40) return { text: "Aceptable", cls: "verdict-ok" };
    return { text: "Mejorable", cls: "verdict-poor" };
  }

  function barChart(items, colorMap) {
    const maxVal = Math.max(...items.map((i) => i.value));
    return items.map((i) => {
      const pct = maxVal > 0 ? (i.value / maxVal) * 100 : 0;
      return `<div class="bar-row">
        <div class="bar-label">${i.label}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pct}%;background:${colorMap[i.label] || "#60A5FA"}">${i.display || i.value.toFixed(0) + "ms"}</div>
        </div>
      </div>`;
    }).join("");
  }

  const colorMap = {};
  runners.forEach((r) => { colorMap[r.name] = r.color; });

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Benchmark - Test Runners</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #0F172A; color: #E2E8F0; padding: 2rem; line-height: 1.6;
  }
  .container { max-width: 1200px; margin: 0 auto; }
  header {
    text-align: center; margin-bottom: 3rem; padding: 2rem;
    background: linear-gradient(135deg, #1E293B 0%, #0F172A 100%);
    border: 1px solid #334155; border-radius: 16px;
  }
  header h1 { font-size: 2.2rem; color: #F8FAFC; margin-bottom: 0.5rem; }
  header .subtitle { color: #94A3B8; font-size: 1rem; margin-bottom: 1rem; }
  header .meta { color: #64748B; font-size: 0.85rem; }
  header .meta span { margin: 0 0.5rem; }

  .section {
    background: #1E293B; border: 1px solid #334155; border-radius: 12px;
    padding: 1.5rem; margin-bottom: 1.5rem;
  }
  .section h2 {
    font-size: 1.3rem; color: #F8FAFC; margin-bottom: 1rem;
    padding-bottom: 0.5rem; border-bottom: 1px solid #334155;
  }
  .section h3 { font-size: 1rem; color: #94A3B8; margin: 1rem 0 0.5rem; }
  .section p.desc { color: #94A3B8; font-size: 0.85rem; margin-bottom: 1rem; }

  .scorecard-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1.5rem; margin-bottom: 1rem;
  }
  .score-card {
    background: #0F172A; border: 1px solid #334155; border-radius: 12px;
    padding: 1.5rem; text-align: center; position: relative; overflow: hidden;
  }
  .score-card::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; }
  .score-card:nth-child(1)::before { background: ${runners[0].color}; }
  .score-card:nth-child(2)::before { background: ${runners[1].color}; }
  .score-card:nth-child(3)::before { background: ${runners[2].color}; }
  .score-card .runner-name { font-size: 1.4rem; font-weight: 700; margin-bottom: 0.25rem; }
  .score-card .runner-version { color: #64748B; font-size: 0.85rem; margin-bottom: 1rem; }
  .score-total { font-size: 3.5rem; font-weight: 800; line-height: 1; margin-bottom: 0.25rem; }
  .score-total span { font-size: 1.2rem; color: #64748B; }

  .verdict-excellent { color: #4ADE80; }
  .verdict-good { color: #60A5FA; }
  .verdict-ok { color: #FBBF24; }
  .verdict-poor { color: #F87171; }

  .score-breakdown {
    display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem; margin-top: 1rem; text-align: left;
  }
  .score-item {
    display: flex; justify-content: space-between; align-items: center;
    padding: 0.3rem 0.5rem; background: #1E293B; border-radius: 6px; font-size: 0.78rem;
  }
  .score-item .label { color: #94A3B8; }
  .score-item .value { font-weight: 600; }

  .bar-chart { margin: 0.5rem 0; }
  .bar-row { display: flex; align-items: center; margin-bottom: 0.6rem; }
  .bar-label { width: 110px; font-size: 0.85rem; font-weight: 600; flex-shrink: 0; }
  .bar-track { flex: 1; height: 28px; background: #0F172A; border-radius: 6px; overflow: hidden; position: relative; }
  .bar-fill {
    height: 100%; border-radius: 6px; display: flex; align-items: center;
    padding: 0 8px; font-size: 0.75rem; font-weight: 600; color: #fff; min-width: fit-content;
  }

  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th {
    background: #0F172A; color: #94A3B8; font-weight: 600; text-transform: uppercase;
    font-size: 0.73rem; letter-spacing: 0.05em; padding: 0.65rem; text-align: left;
    border-bottom: 1px solid #334155;
  }
  td { padding: 0.65rem; border-bottom: 1px solid #1E293B; }
  tr:hover td { background: rgba(99, 102, 241, 0.05); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 0.73rem; font-weight: 600; }
  .badge-yes { background: #065F46; color: #6EE7B7; }
  .badge-no { background: #7F1D1D; color: #FCA5A5; }
  .badge-best { background: #1E3A5F; color: #60A5FA; }
  .badge-na { background: #334155; color: #94A3B8; }

  .feature-grid { display: grid; grid-template-columns: 200px repeat(${runners.length}, 1fr); gap: 0; }
  .feature-grid .fh { font-weight: 600; color: #94A3B8; font-size: 0.8rem; padding: 0.5rem; border-bottom: 1px solid #334155; }
  .feature-grid .fc { text-align: center; padding: 0.5rem; border-bottom: 1px solid #1E293B; font-size: 0.85rem; }
  .feature-grid .fl { padding: 0.5rem; border-bottom: 1px solid #1E293B; font-size: 0.85rem; color: #CBD5E1; }

  .radar-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1.5rem; }
  .radar-item { background: #0F172A; border-radius: 8px; padding: 1rem; }
  .metric-bars { margin-top: 0.5rem; }
  .metric-row { display: flex; align-items: center; margin-bottom: 0.4rem; font-size: 0.8rem; }
  .metric-label { width: 100px; color: #94A3B8; }
  .metric-track { flex: 1; height: 12px; background: #1E293B; border-radius: 4px; overflow: hidden; margin: 0 8px; }
  .metric-fill { height: 100%; border-radius: 4px; }
  .metric-val { width: 30px; text-align: right; font-weight: 600; font-size: 0.75rem; }

  .conclusion {
    background: linear-gradient(135deg, #1E293B 0%, #162032 100%);
    border: 1px solid #334155; border-radius: 12px; padding: 2rem; text-align: center; margin-top: 1.5rem;
  }
  .conclusion h2 { border: none; padding: 0; margin-bottom: 1rem; }
  .ranking-item { display: inline-block; margin: 0.5rem 1rem; }
  .ranking-pos { font-size: 0.85rem; color: #64748B; }
  .ranking-name { font-size: 1.1rem; font-weight: 700; }
  .ranking-score { font-size: 0.9rem; color: #94A3B8; }

  .weights-note { color: #64748B; font-size: 0.78rem; text-align: center; margin-top: 0.75rem; }
  .callout { background: #172135; border-left: 3px solid #3B82F6; padding: 0.75rem 1rem; margin: 1rem 0; border-radius: 0 6px 6px 0; font-size: 0.85rem; color: #94A3B8; }
  footer { text-align: center; color: #475569; font-size: 0.8rem; margin-top: 2rem; padding-top: 1rem; border-top: 1px solid #1E293B; }

  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
  @media (max-width: 768px) { .two-col { grid-template-columns: 1fr; } }

  .npm-stat { text-align: center; padding: 1rem; }
  .npm-stat .big { font-size: 1.8rem; font-weight: 800; }
  .npm-stat .lbl { font-size: 0.8rem; color: #94A3B8; }
</style>
</head>
<body>
<div class="container">

<header>
  <h1>Benchmark: Test Runners</h1>
  <div class="subtitle">Analisis objetivo: rendimiento, ecosistema, madurez y funcionalidades</div>
  <div class="meta">
    <span>${meta.date.split("T")[0]}</span>
    <span>&middot;</span>
    <span>${meta.platform} &middot; Node ${meta.node}</span>
    <span>&middot;</span>
    <span>${meta.runs} iteraciones por metrica</span>
  </div>
</header>

<!-- SCORECARD -->
<div class="scorecard-grid">
${runners.map((r) => {
  const s = scores.find((sc) => sc.runner === r.name);
  const eco = ecosystemMetrics.find((e) => e.runner === r.name);
  const v = verdict(s.total);
  return `
  <div class="score-card">
    <div class="runner-name">${r.name}</div>
    <div class="runner-version">v${eco.version}</div>
    <div class="score-total ${v.cls}">${s.total}<span>/100</span></div>
    <div class="${v.cls}" style="font-weight:600;margin-bottom:0.5rem">${v.text}</div>
    <div class="score-breakdown">
      <div class="score-item"><span class="label">Velocidad</span><span class="value">${s.velocidad}</span></div>
      <div class="score-item"><span class="label">Cold Start</span><span class="value">${s.coldStart}</span></div>
      <div class="score-item"><span class="label">Tamanio</span><span class="value">${s.tamanio}</span></div>
      <div class="score-item"><span class="label">Deps</span><span class="value">${s.dependencias}</span></div>
      <div class="score-item"><span class="label">Fiabilidad</span><span class="value">${s.fiabilidad}</span></div>
      <div class="score-item"><span class="label">Estabilidad</span><span class="value">${s.estabilidad}</span></div>
      <div class="score-item"><span class="label">Madurez</span><span class="value">${s.madurez}</span></div>
      <div class="score-item"><span class="label">Features</span><span class="value">${s.features}</span></div>
    </div>
  </div>`;
}).join("")}
</div>
<p class="weights-note">Velocidad 20% &middot; Cold Start 5% &middot; Tamanio 5% &middot; Deps 5% &middot; Fiabilidad 15% &middot; Estabilidad 10% &middot; Madurez 20% &middot; Features 20%</p>

<!-- RENDIMIENTO -->
<div class="section">
  <h2>Rendimiento (mediana de ${RUNS} ejecuciones)</h2>
  <p class="desc">Tiempo total para ejecutar toda la suite de tests (${availableTypes.map((t) => scaleData[t].count).reduce((a, b) => a + b, 0)} tests en ${availableTypes.length} categorias).</p>
  <div class="bar-chart">
  ${barChart(runners.map((r) => ({ label: r.name, value: perfData[r.name].median })), colorMap)}
  </div>
  <table>
    <tr><th>Runner</th><th class="num">Min</th><th class="num">Max</th><th class="num">Mediana</th><th class="num">Promedio</th><th class="num">Stddev</th><th class="num">Exitos</th></tr>
    ${runners.map((r) => {
      const d = perfData[r.name];
      const isBest = d.median === Math.min(...runners.map((x) => perfData[x.name].median));
      return `<tr>
        <td>${r.name} ${isBest ? '<span class="badge badge-best">MAS RAPIDO</span>' : ""}</td>
        <td class="num">${d.min.toFixed(0)}ms</td><td class="num">${d.max.toFixed(0)}ms</td>
        <td class="num"><strong>${d.median.toFixed(0)}ms</strong></td><td class="num">${d.avg.toFixed(0)}ms</td>
        <td class="num">${d.stddev.toFixed(0)}ms</td><td class="num">${Math.round(d.successRate * RUNS)}/${RUNS}</td>
      </tr>`;
    }).join("")}
  </table>
</div>

<!-- COLD START -->
<div class="section">
  <h2>Cold Start</h2>
  <p class="desc">Primera ejecucion sin cache. Importante para CI/CD donde cada run empieza de cero.</p>
  <div class="bar-chart">
  ${barChart(coldResults.map((c) => ({ label: c.runner, value: c.timeMs })), colorMap)}
  </div>
</div>

<!-- ESCALABILIDAD POR TIPO -->
${availableTypes.length > 0 ? `
<div class="section">
  <h2>Escalabilidad por Tipo de Test</h2>
  <p class="desc">Rendimiento con diferentes cargas: tests triviales, asincronos y computacionalmente pesados.</p>
  ${availableTypes.map((type) => {
    const data = scaleData[type];
    return `
  <h3>${type.charAt(0).toUpperCase() + type.slice(1)} (${data.count} tests)</h3>
  <div class="bar-chart">
    ${barChart(runners.map((r) => ({
      label: r.name,
      value: data.results[r.name].timeMs,
      display: `${data.results[r.name].timeMs.toFixed(0)}ms (${data.results[r.name].msPerTest.toFixed(1)}ms/test)`
    })), colorMap)}
  </div>`;
  }).join("")}
</div>` : ""}

<!-- ECOSISTEMA Y MADUREZ (dos columnas) -->
<div class="two-col">
  <div class="section">
    <h2>Ecosistema</h2>
    <table>
      <tr><th>Runner</th><th class="num">Instalacion</th><th class="num">Deps</th><th class="num">Paquetes</th></tr>
      ${ecosystemMetrics.map((e) => {
        const isBest = parseFloat(e.installSizeMB) === Math.min(...ecosystemMetrics.map((x) => parseFloat(x.installSizeMB)));
        return `<tr>
          <td>${e.runner} ${isBest ? '<span class="badge badge-best">LIVIANO</span>' : ""}</td>
          <td class="num">${e.installSizeMB} MB</td>
          <td class="num">${e.directDeps}</td>
          <td class="num">${e.totalPackages}</td>
        </tr>`;
      }).join("")}
    </table>
  </div>

  <div class="section">
    <h2>Madurez (npm)</h2>
    <table>
      <tr><th>Runner</th><th class="num">Descargas/sem</th><th class="num">Versiones</th><th>Primera pub.</th><th>Ultima pub.</th></tr>
      ${runners.map((r) => {
        const n = npmData[r.name];
        const isBest = n.weeklyDownloads === Math.max(...runners.map((x) => npmData[x.name].weeklyDownloads));
        return `<tr>
          <td>${r.name} ${isBest ? '<span class="badge badge-best">MAS POPULAR</span>' : ""}</td>
          <td class="num">${(n.weeklyDownloads || 0).toLocaleString()}</td>
          <td class="num">${n.totalVersions}</td>
          <td>${n.firstPublish}</td>
          <td>${n.lastPublish}</td>
        </tr>`;
      }).join("")}
    </table>
  </div>
</div>

<!-- FEATURES MATRIX -->
<div class="section">
  <h2>Matriz de Funcionalidades</h2>
  <p class="desc">Comparativa de features soportadas. Esto pesa 20% en el score final.</p>
  <div class="feature-grid">
    <div class="fh">Feature</div>
    ${runners.map((r) => `<div class="fh" style="text-align:center">${r.name}</div>`).join("")}
    ${Object.entries(FEATURE_LABELS).map(([key, label]) => {
      return `<div class="fl">${label}</div>
      ${runners.map((r) => `<div class="fc">${r.features[key] ? '<span class="badge badge-yes">SI</span>' : '<span class="badge badge-no">NO</span>'}</div>`).join("")}`;
    }).join("")}
    <div class="fl" style="font-weight:600">Total</div>
    ${runners.map((r) => {
      const count = Object.values(r.features).filter(Boolean).length;
      const total = Object.keys(r.features).length;
      return `<div class="fc" style="font-weight:600">${count}/${total}</div>`;
    }).join("")}
  </div>
</div>

<!-- DETECCION DE FALLOS -->
<div class="section">
  <h2>Deteccion de Fallos</h2>
  <p class="desc">Se ejecuta un test que debe fallar (expect(1).toBe(2)) para verificar que el runner retorna exit code != 0.</p>
  <table>
    <tr><th>Runner</th><th>Detecto el fallo</th><th class="num">Exit code</th><th class="num">Tiempo</th></tr>
    ${failResults.map((f) => `<tr>
      <td>${f.runner}</td>
      <td><span class="badge ${f.detected ? "badge-yes" : "badge-no"}">${f.detected ? "SI" : "NO"}</span></td>
      <td class="num">${f.exitCode}</td>
      <td class="num">${f.timeMs.toFixed(0)}ms</td>
    </tr>`).join("")}
  </table>
</div>

<!-- PERFILES VISUALES -->
<div class="section">
  <h2>Perfil por Runner</h2>
  <div class="radar-grid">
  ${runners.map((r) => {
    const s = scores.find((sc) => sc.runner === r.name);
    const metrics = [
      { label: "Velocidad", val: s.velocidad },
      { label: "Cold Start", val: s.coldStart },
      { label: "Tamanio", val: s.tamanio },
      { label: "Deps", val: s.dependencias },
      { label: "Fiabilidad", val: s.fiabilidad },
      { label: "Estabilidad", val: s.estabilidad },
      { label: "Madurez", val: s.madurez },
      { label: "Features", val: s.features },
    ];
    return `
    <div class="radar-item">
      <strong>${r.name}</strong> <span style="color:#64748B;font-size:0.8rem">(${s.total}/100)</span>
      <div class="metric-bars">
        ${metrics.map((m) => `
        <div class="metric-row">
          <span class="metric-label">${m.label}</span>
          <div class="metric-track">
            <div class="metric-fill" style="width:${m.val}%;background:${r.color}"></div>
          </div>
          <span class="metric-val">${m.val}</span>
        </div>`).join("")}
      </div>
    </div>`;
  }).join("")}
  </div>
</div>

<!-- CONCLUSION -->
<div class="conclusion">
  <h2>Ranking Final</h2>
  ${(() => {
    const sorted = [...scores].sort((a, b) => b.total - a.total);
    return `<div style="display:flex;justify-content:center;flex-wrap:wrap;gap:2rem;margin:1.5rem 0">
      ${sorted.map((s, i) => {
        const v = verdict(s.total);
        const size = i === 0 ? "2rem" : "1.3rem";
        const medal = i === 0 ? "&#129351;" : i === 1 ? "&#129352;" : "&#129353;";
        return `<div class="ranking-item">
          <div style="font-size:${size}">${medal}</div>
          <div class="ranking-name ${v.cls}">${s.runner}</div>
          <div class="ranking-score">${s.total}/100 &middot; ${v.text}</div>
        </div>`;
      }).join("")}
    </div>`;
  })()}
  <div class="callout" style="max-width:700px;margin:1rem auto;text-align:left">
    <strong>Metodologia:</strong> Cada metrica se normaliza 0-100 relativo a los participantes.
    Las metricas de madurez (descargas npm, versiones publicadas) y funcionalidades (features soportadas)
    pesan igual que la velocidad (20% cada una), para evitar sesgo hacia proyectos nuevos pero rapidos
    que aun no tienen ecosistema probado en produccion.
  </div>
</div>

<footer>
  Generado automaticamente &middot; ${meta.date} &middot; bencharmk-bb
</footer>

</div>
</body>
</html>`;

  const htmlPath = path.join(__dirname, "..", "benchmark-report.html");
  fs.writeFileSync(htmlPath, html);
  console.log(`\nReporte HTML: benchmark-report.html`);

  const report = { meta, ecosystem: ecosystemMetrics, npmData, coldStart: coldResults, performance: perfData, scalability: scaleData, failDetection: failResults, features: Object.fromEntries(runners.map((r) => [r.name, r.features])), scorecard: scores };
  const jsonPath = path.join(__dirname, "..", "benchmark-results.json");
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
  console.log(`Resultados JSON: benchmark-results.json`);
})();
