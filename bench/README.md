# Mirro browser benchmark

## Shared server path

From `backend/`, set `MIRRO_PG_BIN` to the directory containing your PostgreSQL binaries and run `node test/shared-benchmark.mjs`. This creates a disposable PostgreSQL cluster, seeds 2,000 mixed objects through the public evaluation REST endpoints, restarts the app between samples, and checks both HTTP projection and the first full Yjs WebSocket sync five times. Every sample must be under two seconds. The result is a protocol measurement, not a browser paint or smooth-panning measurement.

One Windows run with Node 22.18 and PostgreSQL 18 recorded a worst-case HTTP read of 1,188 ms and first WebSocket sync of 1,584 ms across five samples. Seeding is separate from the load gate and took 241 seconds in that run.

## UI check

With the same setup and a fresh `npm run build`, `node bench/ui-check.mjs` opens an evaluation board as the owner and drives the interface in Chromium: zoom steps and Shift+1, single-key tools, bulk styling and font size, text corner resize, system-clipboard paste of a list, the template gallery, a plain click with a shape tool creating nothing, drawing a diamond by dragging, the quick-connect handle, snapping to another shape's edge, changing shape, border pattern and exact width, aligning a multi-selection, layer order through the objects API, the shortcut sheet and the collapsible side panel. Screenshots go to `test-results/ui-check/`.

## Shared Chromium check

Install dependencies in the root and `backend/`, set `MIRRO_PG_BIN` as above, then run:

```sh
npx playwright install chromium
npm run build
node bench/shared-browser.mjs
```

The runner creates six separate signed-in browser contexts and checks that all six edits persist. It then edits and undoes a note originally created by the REST endpoint. On a separate 2,000-object board it measures navigation through the first synced canvas paint in three fresh browser contexts, then drives a drag with real browser pointer events. [GitHub CI](https://github.com/JAYATIAHUJA/Mirro/actions/runs/52072135082) recorded a worst load of 318 ms and pan sample intervals of 33 ms median and 34 ms worst. Panning intervals include automation overhead; they are not a guarantee about display FPS on other hardware.

## Local canvas

From the repository root, build and serve the production app on the dedicated
benchmark origin:

```powershell
npm.cmd run build
npm.cmd run preview -- --host 127.0.0.1 --port 5184 --strictPort
```

Use a visible browser tab at `http://127.0.0.1:5184/`. **The runner overwrites
its fixed-ID benchmark board in IndexedDB.** Do not use that origin for real boards.
With the Factory desktop browser, run these in another PowerShell:

```powershell
agent-browser --cdp $env:AGENT_BROWSER_CDP open http://127.0.0.1:5184/
Get-Content -Raw .\bench\board-browser.js |
  agent-browser --cdp $env:AGENT_BROWSER_CDP eval --stdin --timeout 24000
```

The default run makes one pass at each of 100, 500, 1,000 and 2,000 objects.
The same clusters, IDs, styles, positions and bindings are generated every run.
They contain frames, sticky notes, rectangles, ellipses, text, connectors and
arrows. Thirty percent of objects are connectors, including free and bound
endpoints. Repeat the command to obtain multiple samples, without other tabs
or profiling workloads running. For a longer run, use `window.mirroBenchOptions`
to set `counts`, `repeats` and `steps`. Run slowly enough to keep the automation
tool within its evaluation timeout, for example one board size per invocation.

`interactiveMs` measures iframe navigation through board hydration and canvas
attachment. `hitReadyMs` also waits a frame and verifies that the canvas can hit
the note. Load times are for local, warm browsing, not a cold network visit.
The runner sends one mouse or wheel event per animation frame. Report both
frame cadence and the worst frame; FPS alone hides stalls. The automated input
is synthetic, so the results do not include physical input or display latency.

Use separate runs for attribution. `diagnostics: true` counts Konva draw
requests, scene draws and hit draws, and records IndexedDB `put` measurements.
For `react: true`, first register `bench/react-probe.js` as a browser init
script (for example, `agent-browser --cdp $env:AGENT_BROWSER_CDP --init-script
.\bench\react-probe.js open http://127.0.0.1:5184/`). It collects React commit
and performed-work counts on the actual board route. Production component names
can be minified. For a Chrome trace, run
`agent-browser profiler start` before invoking the runner and `agent-browser
profiler stop <path>` afterward, using the same browser endpoint. Do not compare
instrumented frame times with uninstrumented runs.

```powershell
npm.cmd run dev -- --host 127.0.0.1 --port 5185 --strictPort
```

On `http://127.0.0.1:5185/`, set `window.mirroBenchOptions = { micro: true }`
and evaluate the runner to time connector geometry and single-object movement
with and without a full history stack. This mode imports the source modules
and doesn't seed storage.
