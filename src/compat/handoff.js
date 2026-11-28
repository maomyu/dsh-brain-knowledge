const nativeEntryIds = [
  'tools', 'workspace', 'sandbox-policy', 'sandbox', 'fs-sandbox', 'subprocess', 'bash-sandbox',
]

export async function apply(ctx) {
  // Cordis applies sibling entry changes concurrently. A disabled native entry may
  // still own its service while its dependents are shutting down.
  const entries = ctx.fiber.entry.parent.tree.store
  await Promise.all(nativeEntryIds.map(async id => {
    const entry = entries[id]
    if (!entry?.disabled || !entry.fiber) return
    const { fiber } = entry
    // A disposed fiber retains its last startup error. Wait only for current
    // lifecycle work, including transitions begun during disposal.
    while (fiber.inertia) await fiber.inertia
  }))
  ctx.provide('brainCompatibilityReady', true)
}
