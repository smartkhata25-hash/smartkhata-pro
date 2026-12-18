async function refreshReplica({ checkpoint, incremental, baseline, apply, requireBaseline }) {
  if (checkpoint && incremental) {
    try { return await apply(await incremental(checkpoint), true); }
    catch (cause) { if (!await requireBaseline(cause)) throw cause; }
  }
  return apply(await baseline(), false);
}

module.exports = refreshReplica;
