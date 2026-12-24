// Run this file with agent-browser eval --stdin on an isolated Mirro preview origin.
// Set window.mirroBenchOptions before running to select counts, repeats, or diagnostics.
(async () => {
  if (location.hostname !== '127.0.0.1' || ![5184, 5185].includes(Number(location.port))) {
    throw new Error('Use the dedicated benchmark origin at 127.0.0.1:5184 or :5185. This replaces its local board.')
  }
  const {
    counts = [100, 500, 1000, 2000], repeats = 1, steps = 12,
    diagnostics = false, react = false, micro = false,
  } = window.mirroBenchOptions ?? {}
  if (!micro && document.visibilityState !== 'visible') throw new Error('Show the benchmark tab before running')

  function fixture(count) {
    const objects = []
    const style = { fill: '#fffefa', stroke: '#aaa6b4', strokeWidth: 1, textColor: '#28272e', fontSize: 15, textAlign: 'left' }
    for (let i = 0; objects.length < count; i++) {
      const x = 48 + (i % 10) * 380
      const y = 90 + Math.floor(i / 10) * 294
      const id = `cluster-${i}`
      const frameId = `${id}-frame`
      const box = (type, suffix, dx, dy, w, h, text, more) => ({
        ...style, id: `${id}-${suffix}`, type, x: x + dx, y: y + dy, w, h, text, frameId, ...more,
      })
      const line = (suffix, start, end, arrowHead) => ({
        type: 'connector', id: `${id}-${suffix}`, frameId, text: '', stroke: '#5953c8', strokeWidth: 2,
        start, end, arrowHead,
      })
      const bound = (suffix, u, v) => ({ kind: 'bound', targetId: `${id}-${suffix}`, anchor: { u, v } })
      objects.push(
        box('frame', 'frame', 0, 0, 344, 254, `Planning group ${i + 1}`, { frameId: undefined }),
        box('sticky', 'note', 28, 45, 120, 75, 'Capture a proposal', { fill: '#f6e8b6' }),
        box('rectangle', 'step', 196, 45, 112, 75, 'Review', {}),
        box('ellipse', 'decision', 195, 143, 113, 68, 'Decision', { fill: '#d2e5ef' }),
        box('text', 'heading', 28, 147, 120, 34, 'Next steps', {}),
        box('sticky', 'followup', 32, 187, 125, 54, 'Check evidence', { fill: '#d8e6d6' }),
        line('proposal', bound('note', 1, 0.5), bound('step', 0, 0.5), 'end'),
        line('review', bound('step', 0.5, 1), bound('decision', 0.5, 0), 'none'),
        line('result', bound('decision', 0, 0.5), { kind: 'free', x: x + 151, y: y + 182 }, 'end'),
        box('rectangle', 'tag', 161, 209, 96, 30, 'Next', { fill: '#ddd8f2' }),
      )
    }
    return { title: `Mirro benchmark ${count}`, objects: objects.slice(0, count) }
  }

  async function seed(board) {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('mirro-local', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('boards')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      await new Promise((resolve, reject) => {
        const txn = db.transaction('boards', 'readwrite')
        txn.oncomplete = resolve
        txn.onabort = () => reject(txn.error)
        txn.objectStore('boards').put({ version: 3, board }, 'current')
      })
    } finally {
      db.close()
    }
  }

  const raf = () => new Promise(requestAnimationFrame)
  const wait = async (check, description = 'expected state') => {
    const until = performance.now() + 10000
    do {
      const result = check()
      if (result) return result
      await raf()
    } while (performance.now() < until)
    throw new Error(`Benchmark timed out waiting for ${description}`)
  }
  const stats = (values) => {
    const ordered = values.slice().sort((a, b) => a - b)
    const round = (n) => Math.round(n * 10) / 10
    const mean = values.reduce((a, b) => a + b, 0) / values.length
    return { n: values.length, mean: round(mean), p95: round(ordered[Math.ceil(ordered.length * 0.95) - 1]), max: round(ordered.at(-1)) }
  }

  if (micro) {
    const { getConnectorPoints, getObjectBounds } = await import('/src/features/board/geometry.ts')
    const { boardHistoryReducer, createBoardHistory } = await import('/src/features/board/boardHistory.ts')
    const { boardReducer } = await import('/src/features/board/model.ts')
    const { buildCanvasScene } = await import('/src/features/board/canvasScene.ts')
    const measure = (work) => {
      const samples = []
      let guard = 0
      for (let i = 0; i < 35; i++) {
        const start = performance.now()
        guard += work(i)
        if (i >= 5) samples.push(performance.now() - start)
      }
      if (!guard) throw new Error('Benchmark did not consume results')
      return stats(samples)
    }
    return counts.map((count) => {
      const board = fixture(count)
      const connectors = board.objects.filter((item) => item.type === 'connector')
      const history = createBoardHistory(board)
      const actionFor = (i) => ({ type: 'objects/moved', ids: ['cluster-0-note'], dx: i + 1, dy: 2 })
      let filledHistory = history
      for (let i = 0; i < 55; i++) {
        filledHistory = boardHistoryReducer(filledHistory, { type: 'board/edited', actions: [actionFor(i)] })
      }
      return {
        count,
        connectorGeometryMs: measure(() => connectors.reduce((sum, connector) =>
          sum + getConnectorPoints(connector, board.objects)[0].x + getObjectBounds(connector, board.objects).w, 0)),
        indexedSceneBuildMs: measure(() => buildCanvasScene(board.objects).lines.size),
        moveReducerMs: measure((i) => boardReducer(board, actionFor(i)).objects[1].x),
        moveWithFullHistoryMs: measure((i) =>
          boardHistoryReducer(filledHistory, { type: 'board/edited', actions: [actionFor(i)] }).present.objects[1].x),
      }
    })
  }

  async function run(count, iteration) {
    await seed(fixture(count))
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;inset:0;z-index:999;width:100%;height:100%;border:0;background:white'
    if (react) {
      const html = await (await fetch('/')).text()
      frame.srcdoc = html.replace('<head>', `<head><script>
        window.mirroReactCommits = [];
        let renderer = 0;
        window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
          supportsFiber: true,
          inject() { return ++renderer },
          onCommitFiberUnmount() {},
          onCommitFiberRoot(id, root) {
            const counts = {};
            const visit = (fiber) => {
              if (!fiber) return;
              if (fiber.flags & 1) {
                const name = fiber.type?.displayName || fiber.type?.name;
                if (name) counts[name] = (counts[name] || 0) + 1;
              }
              visit(fiber.child); visit(fiber.sibling);
            };
            visit(root.current);
            window.mirroReactCommits.push({ renderer: id, phase: window.mirroPhase, counts });
          }
        };
      </script>`)
    } else {
      frame.src = `/?mirro-bench=${count}-${iteration}`
    }
    document.body.append(frame)
    try {
      const win = frame.contentWindow
      const ready = await wait(() => {
        const doc = frame.contentDocument
        const stage = win.Konva?.stages?.[0]
        const canvas = doc?.querySelector('.konvajs-content')
        if (doc?.querySelector('#board-title')?.value === `Mirro benchmark ${count}`
          && doc.querySelector('[aria-label="Mirro whiteboard canvas"]').tabIndex === 0
          && stage?.getChildren()[0]?.getChildren().length && canvas) {
          return { doc, canvas, stage }
        }
      }, 'canvas readiness')
      const { doc, canvas, stage } = ready
      const interactiveMs = win.performance.now()
      await raf()
      const hitReady = !!stage.getIntersection({ x: 102, y: 160 })
      if (!hitReady) throw new Error('Canvas did not hit the fixture note')
      const hitReadyMs = win.performance.now()
      const navigation = win.performance.getEntriesByType('navigation')[0]
      const assets = win.performance.getEntriesByType('resource').filter((entry) => /\.(js|css)$/.test(entry.name))
      const button = (label) => doc.querySelector(`button[aria-label="${label}"]`)
      const dispatch = (type, x, y, options) => canvas.dispatchEvent(new win.MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...options,
      }))
      const wheel = (delta) => canvas.dispatchEvent(new win.WheelEvent('wheel', {
        bubbles: true, cancelable: true, clientX: 264, clientY: 290, deltaY: delta,
      }))
      const settle = async () => { await raf(); await raf() }
      const diag = {}
      let phase
      let writes = 0
      const layer = stage.getChildren()[0]
      const timers = {}
      if (diagnostics) {
        for (const key of ['drawScene', 'drawHit', 'batchDraw']) {
          const original = layer[key]
          layer[key] = function (...args) {
            const started = performance.now()
            try { return original.apply(this, args) } finally {
              if (phase) (timers[phase][key] ??= []).push(performance.now() - started)
            }
          }
        }
        const originalPut = win.IDBObjectStore.prototype.put
        win.IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'boards') writes++
          const started = performance.now()
          try { return originalPut.apply(this, args) } finally {
            if (phase) (timers[phase].put ??= []).push(performance.now() - started)
          }
        }
      }
      const gesture = async (name, begin, move, end) => {
        await settle()
        phase = name
        if (react) win.mirroPhase = name
        timers[name] = {}
        const intervals = []
        const dispatchTimes = []
        begin?.()
        let previous = await raf()
        for (let i = 1; i <= steps; i++) {
          const started = performance.now()
          move(i)
          dispatchTimes.push(performance.now() - started)
          const current = await raf()
          intervals.push(current - previous)
          previous = current
        }
        const endStarted = performance.now()
        end?.()
        await raf()
        const releaseToFrame = performance.now() - endStarted
        await settle()
        phase = undefined
        if (react) win.mirroPhase = undefined
        diag[name] = Object.fromEntries(Object.entries(timers[name]).map(([k, values]) => [k, stats(values)]))
        return { frameMs: stats(intervals), fps: Math.round(1000 * steps / intervals.reduce((a, b) => a + b, 0)),
          over25ms: intervals.filter((n) => n > 25).length, dispatchMs: stats(dispatchTimes), releaseToFrameMs: Math.round(releaseToFrame * 10) / 10 }
      }
      button('Pan canvas').click()
      await settle()
      const pan = await gesture('pan',
        () => dispatch('mousedown', 255, 246),
        (i) => dispatch('mousemove', 255 - i * 4, 246 - i * 2),
        () => dispatch('mouseup', 255 - steps * 4, 246 - steps * 2))
      if (stage.x() === 0) throw new Error('Pan did not move the camera')
      const zoom = await gesture('zoom', null, (i) => wheel(i <= steps / 2 ? 100 : -100))
      button('Select and move').click()
      doc.querySelector('.editor-zoom .editor-popover-trigger').click()
      const reset = await wait(() => [...doc.querySelectorAll('.editor-menu-action')].find((node) => node.textContent === 'Reset view'))
      reset.click()
      await settle()
      const object = stage.getIntersection({ x: 102, y: 160 })?.getParent()
      const originalX = object?.x()
      const drag = await gesture('drag', () => dispatch('mousedown', 102, 160),
        (i) => dispatch('mousemove', 102 + i, 160 + i / 2),
        () => dispatch('mouseup', 102 + steps, 160 + steps / 2))
      if (object?.x() === originalX) throw new Error('Drag did not move the fixture note')
      const transformer = stage.findOne('Transformer')
      const handle = transformer?.findOne('.bottom-right')
      const anchor = handle?.getAbsolutePosition()
      const previousWidth = object?.getClientRect().width
      if (!anchor) throw new Error('Resize anchor not found')
      const resize = await gesture('resize', () => dispatch('mousedown', anchor.x, anchor.y),
        (i) => dispatch('mousemove', anchor.x + i, anchor.y + i / 2),
        () => dispatch('mouseup', anchor.x + steps, anchor.y + steps / 2))
      if (!(object?.getClientRect().width > previousWidth)) throw new Error('Resize did not widen the note')
      phase = 'save'
      timers.save = {}
      await wait(() => doc.querySelector('.editor-save')?.dataset.status === 'saved', 'edit autosave')
      phase = undefined
      diag.save = Object.fromEntries(Object.entries(timers.save).map(([k, values]) => [k, stats(values)]))
      const result = { count, iteration, viewport: [win.innerWidth, win.innerHeight, win.devicePixelRatio],
        interactiveMs: Math.round(interactiveMs), hitReadyMs: Math.round(hitReadyMs),
        domContentLoadedMs: Math.round(navigation?.domContentLoadedEventEnd ?? 0),
        assets: assets.map((entry) => ({ file: new URL(entry.name).pathname, bytes: entry.encodedBodySize, transfer: entry.transferSize })),
        pan, zoom, drag, resize,
        ...(diagnostics ? { writes, draw: diag, konva: win.Konva.version } : {}),
        ...(react ? { reactCommits: win.mirroReactCommits
          .filter((entry) => entry.phase)
          .reduce((phases, entry) => {
            const phase = phases[entry.phase] ??= { commits: 0, renders: {} }
            phase.commits++
            for (const [name, n] of Object.entries(entry.counts)) phase.renders[name] = (phase.renders[name] ?? 0) + n
            return phases
          }, {}) } : {}),
      }
      return result
    } finally {
      frame.remove()
    }
  }

  const results = []
  for (const count of counts) {
    for (let runNumber = 0; runNumber < repeats; runNumber++) results.push(await run(count, runNumber))
  }
  return results
})()
