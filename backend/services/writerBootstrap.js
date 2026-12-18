const { syncError, writerBootstrapLimits } = require("./syncProtocol");

async function resumeWriterBootstrap({ posting, transport, epoch, clock = Date.now, signal }) {
  let progress = posting.bootstrapProgress();
  if (progress && progress.manifest.exp <= clock()) {
    posting.discardBootstrap();
    progress = null;
  }
  for (let count = 0; count < writerBootstrapLimits.pages; count++) {
    signal?.throwIfAborted();
    const bundle = await transport.tradingStartPage(epoch, progress?.next ?? 0, progress?.manifest.id ?? null, signal);
    if (posting.applyBootstrapPage(bundle)) return;
    progress = posting.bootstrapProgress();
  }
  throw syncError("BASELINE_LIMIT", "The accounting bootstrap reached its page limit.", 413);
}

module.exports = { resumeWriterBootstrap };
