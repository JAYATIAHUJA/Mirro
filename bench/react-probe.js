// Install at document start with agent-browser --init-script. Benchmark origins only.
if (location.hostname === '127.0.0.1' && ['5184', '5185'].includes(location.port)) {
  window.mirroReactCommits = []
  let renderer = 0
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject() { return ++renderer },
    onCommitFiberUnmount() {},
    onCommitFiberRoot(id, root) {
      if (!window.mirroPhase) return
      const counts = {}
      const visit = (fiber) => {
        if (!fiber) return
        if (fiber.flags & 1) {
          const name = fiber.type?.displayName || fiber.type?.name
          if (name) counts[name] = (counts[name] || 0) + 1
        }
        visit(fiber.child)
        visit(fiber.sibling)
      }
      visit(root.current)
      window.mirroReactCommits.push({ renderer: id, phase: window.mirroPhase, counts })
    },
  }
}
