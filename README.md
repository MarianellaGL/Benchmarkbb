# Benchmark: Test Runners

Comparativa objetiva de rendimiento, ecosistema y madurez entre test runners de JavaScript.

## Runners evaluados

| Runner | Version | Descripcion |
|--------|---------|-------------|
| [Jest](https://jestjs.io/) | 30.x | El framework de testing mas popular del ecosistema JS |
| [Vitest](https://vitest.dev/) | 4.x | Test runner nativo de Vite, rapido y moderno |
| [Bugsbasters](https://www.npmjs.com/package/bugsbasters) | 0.3.x | Test runner ligero con core en Rust |

## Metricas

El benchmark evalua **8 dimensiones** para dar una vision completa, no solo velocidad:

| Metrica | Que mide | Peso |
|---------|----------|------|
| Velocidad | Mediana de N ejecuciones de la suite completa | 20% |
| Cold Start | Primera ejecucion sin cache (relevante para CI/CD) | 5% |
| Tamanio | MB totales de instalacion (incluye deps transitivas) | 5% |
| Dependencias | Cantidad total de paquetes que arrastra | 5% |
| Fiabilidad | Detecta correctamente tests que fallan (exit code != 0) | 15% |
| Estabilidad | % de ejecuciones exitosas sobre el total | 10% |
| Madurez | Descargas semanales en npm, versiones publicadas, antiguedad | 20% |
| Features | TypeScript, ESM, coverage, watch, mocking, snapshots, plugins, CI, reporters | 20% |

## Ejecutar el benchmark

```bash
# Instalar dependencias
npm install

# Generar tests (100 de cada tipo)
node scripts/generate-tests.js 100 trivial
node scripts/generate-tests.js 100 async
node scripts/generate-tests.js 100 heavy

# Correr benchmark (el numero es cantidad de iteraciones)
node scripts/run-benchmark.js 3
```

Genera dos archivos:
- `benchmark-report.html` — Reporte visual con graficas y scorecard
- `benchmark-results.json` — Datos crudos en JSON

## Tipos de tests

| Tipo | Descripcion |
|------|-------------|
| `trivial` | `expect(1 + 1).toBe(2)` — mide overhead puro del runner |
| `async` | `await setTimeout(5ms)` — mide manejo de promesas |
| `heavy` | Genera y valida arrays de 1000 elementos — mide carga CPU |

## Metodologia

- Cada metrica se normaliza de 0 a 100 **relativa a los participantes**
- Las metricas de madurez y features pesan igual que la velocidad (20% cada una) para evitar sesgo hacia proyectos nuevos pero rapidos que aun no tienen ecosistema probado
- Los datos de npm se obtienen en tiempo real del registry
- Los scores son reproducibles: misma maquina + mismas iteraciones = mismos resultados

## Estructura del proyecto

```
scripts/
  generate-tests.js    # Genera N tests del tipo indicado
  run-benchmark.js     # Ejecuta el benchmark y genera reportes
tests/
  trivial/             # Tests triviales generados
  async/               # Tests asincronos generados
  heavy/               # Tests pesados generados
setup-globals.js       # Expone la API de bugsbasters como globals
vitest.config.js       # Config de Vitest
```

## Licencia

MIT
