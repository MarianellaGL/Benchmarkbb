const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// ─── Utilidades ───────────────────────────────────────────────
function runWithMetrics(cmd) {
  const startMem = process.memoryUsage().rss;
  const start = process.hrtime.bigint();

  try {
    const output = execSync(cmd, {
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 50 * 1024 * 1024,
    });
    const end = process.hrtime.bigint();
    const endMem = process.memoryUsage().rss;

    return {
      timeMs: Number(end - start) / 1e6,
      memoryDeltaMB: Math.max(0, (endMem - startMem) / 1024 / 1024),
      success: true,
      stdout: output.toString(),
      stderr: "",
      exitCode: 0,
    };
  } catch (err) {
    const end = process.hrtime.bigint();
    return {
      timeMs: Number(end - start) / 1e6,
      memoryDeltaMB: 0,
      success: false,
      stdout: err.stdout ? err.stdout.toString() : "",
      stderr: err.stderr ? err.stderr.toString() : "",
      exitCode: err.status || 1,
    };
  }
}

function getDirectorySizeMB(dirPath) {
  let total = 0;
  try {
    const items = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        total += getDirectorySizeMB(fullPath);
      } else {
        total += fs.statSync(fullPath).size;
      }
    }
  } catch {
    return 0;
  }
  return total / 1024 / 1024;
}

function countDeps(pkgPath) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
    return Object.keys(pkg.dependencies || {}).length;
  } catch {
    return 0;
  }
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

// ─── Configuracion ────────────────────────────────────────────
const RUNS = parseInt(process.argv[2]) || 3;
const TEST_PATH = "tests";

const runners = [
  {
    name: "Jest",
    command: `npx jest ${TEST_PATH} --maxWorkers=4`,
    pkg: "jest",
  },
  {
    name: "Vitest",
    command: `npx vitest run ${TEST_PATH}`,
    pkg: "vitest",
  },
  {
    name: "Bugsbasters",
    command: `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/**/*.test.js"`,
    pkg: "bugsbasters",
  },
];

// ─── 1. Metricas estaticas (se miden una vez) ─────────────────
console.log("=== BENCHMARK DE TEST RUNNERS ===\n");
console.log(`Fecha: ${new Date().toISOString()}`);
console.log(`Iteraciones por runner: ${RUNS}`);
console.log(`Plataforma: ${process.platform} | Node ${process.version}\n`);

console.log("--- METRICAS DE ECOSISTEMA ---\n");

const ecosystemMetrics = runners.map((r) => {
  const pkgDir = path.join(__dirname, "..", "node_modules", r.pkg);
  const pkgJson = path.join(pkgDir, "package.json");
  const sizeMB = getDirectorySizeMB(pkgDir);
  const deps = countDeps(pkgJson);

  let version = "?";
  try {
    version = JSON.parse(fs.readFileSync(pkgJson, "utf-8")).version;
  } catch {}

  // Contar dependencias transitivas (carpetas dentro de node_modules del paquete)
  let transitiveDeps = 0;
  const innerModules = path.join(pkgDir, "node_modules");
  if (fs.existsSync(innerModules)) {
    try {
      transitiveDeps = fs.readdirSync(innerModules).filter((d) => !d.startsWith(".")).length;
    } catch {}
  }

  return {
    runner: r.name,
    version,
    "disco (MB)": sizeMB.toFixed(2),
    "deps directas": deps,
    "deps internas": transitiveDeps,
  };
});

console.table(ecosystemMetrics);

// ─── 2. Cold start (primera ejecucion) ───────────────────────
console.log("\n--- COLD START (primera ejecucion) ---\n");

const coldResults = runners.map((r) => {
  console.log(`  Ejecutando ${r.name} (cold)...`);
  const result = runWithMetrics(r.command);
  return {
    runner: r.name,
    "tiempo (ms)": result.timeMs.toFixed(0),
    exito: result.success ? "SI" : "NO",
  };
});

console.table(coldResults);

// ─── 3. Benchmark con N iteraciones ──────────────────────────
console.log(`\n--- RENDIMIENTO (${RUNS} ejecuciones) ---\n`);

const perfResults = [];

for (const runner of runners) {
  const times = [];
  console.log(`  Benchmarking ${runner.name}...`);

  for (let i = 0; i < RUNS; i++) {
    const result = runWithMetrics(runner.command);
    if (result.success) {
      times.push(result.timeMs);
    }
    process.stdout.write(`    Run ${i + 1}/${RUNS}: ${result.timeMs.toFixed(0)}ms ${result.success ? "OK" : "FAIL"}\n`);
  }

  if (times.length > 0) {
    perfResults.push({
      runner: runner.name,
      "min (ms)": Math.min(...times).toFixed(0),
      "max (ms)": Math.max(...times).toFixed(0),
      "mediana (ms)": median(times).toFixed(0),
      "promedio (ms)": (times.reduce((a, b) => a + b, 0) / times.length).toFixed(0),
      "stddev (ms)": stddev(times).toFixed(0),
      "exitos": `${times.length}/${RUNS}`,
    });
  } else {
    perfResults.push({
      runner: runner.name,
      "min (ms)": "-",
      "max (ms)": "-",
      "mediana (ms)": "-",
      "promedio (ms)": "-",
      "stddev (ms)": "-",
      "exitos": `0/${RUNS}`,
    });
  }
}

console.log("");
console.table(perfResults);

// ─── 4. Escalabilidad (si hay tests triviales y heavy) ───────
const testTypes = ["trivial", "async", "heavy"];
const availableTypes = testTypes.filter((t) =>
  fs.existsSync(path.join(__dirname, "..", "tests", t))
);

if (availableTypes.length > 1) {
  console.log("\n--- ESCALABILIDAD POR TIPO DE TEST ---\n");

  for (const type of availableTypes) {
    const typeDir = path.join(__dirname, "..", "tests", type);
    const testCount = fs.readdirSync(typeDir).filter((f) => f.endsWith(".test.js")).length;
    console.log(`  Tipo: ${type} (${testCount} tests)`);

    const scaleResults = runners.map((r) => {
      const cmd = r.name === "Bugsbasters"
        ? `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/${type}/**/*.test.js"`
        : r.name === "Jest"
        ? `npx jest tests/${type} --maxWorkers=4`
        : `npx vitest run tests/${type}`;

      const result = runWithMetrics(cmd);
      return {
        runner: r.name,
        tipo: type,
        "tiempo (ms)": result.timeMs.toFixed(0),
        "ms/test": (result.timeMs / testCount).toFixed(2),
        exito: result.success ? "SI" : "NO",
      };
    });

    console.table(scaleResults);
  }
}

// ─── 5. Memoria por proceso hijo ─────────────────────────────
console.log("\n--- USO DE MEMORIA (proceso hijo) ---\n");

const memResults = runners.map((r) => {
  // Envolvemos el comando para medir la memoria del proceso hijo
  const wrappedCmd = `node -e "
    const { execSync } = require('child_process');
    const before = process.memoryUsage();
    try { execSync('${r.command.replace(/'/g, "\\'")}', { stdio: 'pipe' }); } catch {}
    const after = process.memoryUsage();
    console.log(JSON.stringify({
      rss: ((after.rss - before.rss) / 1024 / 1024).toFixed(2),
      heap: ((after.heapUsed - before.heapUsed) / 1024 / 1024).toFixed(2),
    }));
  "`;

  try {
    const out = execSync(wrappedCmd, { stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
    const lines = out.split("\n");
    const data = JSON.parse(lines[lines.length - 1]);
    return {
      runner: r.name,
      "RSS delta (MB)": data.rss,
      "Heap delta (MB)": data.heap,
    };
  } catch {
    return {
      runner: r.name,
      "RSS delta (MB)": "error",
      "Heap delta (MB)": "error",
    };
  }
});

console.table(memResults);

// ─── 6. Fiabilidad: tests que fallan a proposito ─────────────
console.log("\n--- DETECCION DE FALLOS ---\n");

const failTestDir = path.join(__dirname, "..", "tests", "__fail_test__");
fs.mkdirSync(failTestDir, { recursive: true });
fs.writeFileSync(
  path.join(failTestDir, "should_fail.test.js"),
  `test('this should fail', () => { expect(1).toBe(2) })\n`
);

const failResults = runners.map((r) => {
  const cmd = r.name === "Bugsbasters"
    ? `node --require ./setup-globals.js node_modules/bugsbasters/dist/cli.js run "tests/__fail_test__/**/*.test.js"`
    : r.name === "Jest"
    ? `npx jest tests/__fail_test__ --maxWorkers=1`
    : `npx vitest run tests/__fail_test__`;

  const result = runWithMetrics(cmd);
  return {
    runner: r.name,
    "detecto fallo": !result.success ? "SI" : "NO (problema!)",
    "exit code": result.exitCode,
    "tiempo (ms)": result.timeMs.toFixed(0),
  };
});

// Limpiar
fs.rmSync(failTestDir, { recursive: true, force: true });

console.table(failResults);

// ─── 7. Resumen y scorecard ──────────────────────────────────
console.log("\n=== SCORECARD FINAL ===\n");

const fastest = perfResults.reduce((a, b) =>
  parseFloat(a["mediana (ms)"]) < parseFloat(b["mediana (ms)"]) ? a : b
);

const lightest = ecosystemMetrics.reduce((a, b) =>
  parseFloat(a["disco (MB)"]) < parseFloat(b["disco (MB)"]) ? a : b
);

const leastDeps = ecosystemMetrics.reduce((a, b) =>
  parseInt(a["deps directas"]) < parseInt(b["deps directas"]) ? a : b
);

console.log(`  Mas rapido (mediana):     ${fastest.runner} (${fastest["mediana (ms)"]}ms)`);
console.log(`  Mas liviano (disco):      ${lightest.runner} (${lightest["disco (MB)"]}MB)`);
console.log(`  Menos dependencias:       ${leastDeps.runner} (${leastDeps["deps directas"]} directas)`);
console.log("");

// Score ponderado
const scores = runners.map((r) => {
  const perf = perfResults.find((p) => p.runner === r.name);
  const eco = ecosystemMetrics.find((e) => e.runner === r.name);
  const fail = failResults.find((f) => f.runner === r.name);

  // Normalizar: menor es mejor, score de 0-100
  const allTimes = perfResults.map((p) => parseFloat(p["mediana (ms)"]) || Infinity);
  const minTime = Math.min(...allTimes);
  const maxTime = Math.max(...allTimes);

  const allSizes = ecosystemMetrics.map((e) => parseFloat(e["disco (MB)"]));
  const minSize = Math.min(...allSizes);
  const maxSize = Math.max(...allSizes);

  const timeScore = maxTime === minTime ? 100 :
    100 - ((parseFloat(perf["mediana (ms)"]) - minTime) / (maxTime - minTime)) * 100;

  const sizeScore = maxSize === minSize ? 100 :
    100 - ((parseFloat(eco["disco (MB)"]) - minSize) / (maxSize - minSize)) * 100;

  const reliabilityScore = fail["detecto fallo"] === "SI" ? 100 : 0;

  const successRate = perf["exitos"]
    ? (parseInt(perf["exitos"].split("/")[0]) / parseInt(perf["exitos"].split("/")[1])) * 100
    : 0;

  // Ponderacion: velocidad 40%, tamanio 20%, fiabilidad 25%, estabilidad 15%
  const total = (timeScore * 0.4) + (sizeScore * 0.2) + (reliabilityScore * 0.25) + (successRate * 0.15);

  return {
    runner: r.name,
    "velocidad": timeScore.toFixed(0),
    "tamanio": sizeScore.toFixed(0),
    "fiabilidad": reliabilityScore.toFixed(0),
    "estabilidad": successRate.toFixed(0),
    "SCORE TOTAL": total.toFixed(0),
  };
});

console.table(scores);

console.log("Ponderacion: velocidad 40% | tamanio 20% | fiabilidad 25% | estabilidad 15%\n");

// ─── 8. Exportar JSON ────────────────────────────────────────
const report = {
  meta: {
    date: new Date().toISOString(),
    platform: process.platform,
    node: process.version,
    runs: RUNS,
  },
  ecosystem: ecosystemMetrics,
  coldStart: coldResults,
  performance: perfResults,
  memory: memResults,
  failDetection: failResults,
  scorecard: scores,
};

const reportPath = path.join(__dirname, "..", "benchmark-results.json");
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(`Resultados exportados a: benchmark-results.json`);
