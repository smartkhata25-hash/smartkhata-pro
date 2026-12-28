require("dotenv").config();

const { once } = require("node:events");
const mongoose = require("mongoose");
const { checkIsolatedOfflineHost, verifyIsolatedOfflineReplica } = require("./services/isolatedOfflineHost");

function serverOptions() {
  const { MONGO_URI: uri, JWT_SECRET: secret, HOST: host, PORT: input = "5000" } = process.env;
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) throw new Error("Configure MONGO_URI with a MongoDB connection URL.");
  if (!secret?.trim()) throw new Error("Configure JWT_SECRET before starting the API.");
  const port = Number(input);
  if (!/^\d+$/.test(input) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT must be between 0 and 65535.");
  return { uri, host, port };
}

async function startServer() {
  const { uri, host, port } = serverOptions();
  const isolatedOfflineHost = checkIsolatedOfflineHost(process.env);
  const app = require("./app");
  const { startAutoBackup } = require("./services/backupScheduler");
  const { startPurchaseAttachmentCleanup } = require("./services/purchaseAttachmentStaging");
  const { startRecovery } = require("./services/permanentDeletion");
  const stopWorkers = [];
  let server;
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    if (isolatedOfflineHost) await verifyIsolatedOfflineReplica(mongoose.connection);
    server = app.listen(port, host);
    await once(server, "listening");
    stopWorkers.push(startAutoBackup());
    stopWorkers.push(startPurchaseAttachmentCleanup());
    stopWorkers.push(startRecovery(isolatedOfflineHost && process.env.SMARTKHATA_OFFLINE_HOST_MODE === "isolated-loopback"));
    let shutdown;
    return {
      port: server.address().port,
      close() {
        if (!shutdown) shutdown = (async () => {
          const cleanup = await Promise.allSettled([
            new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
            ...stopWorkers.filter(Boolean).map((stop) => stop()),
          ]);
          await mongoose.disconnect();
          const failed = cleanup.find((result) => result.status === "rejected");
          if (failed) throw failed.reason;
        })();
        return shutdown;
      },
    };
  } catch (error) {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await Promise.allSettled(stopWorkers.filter(Boolean).map((stop) => stop()));
    await mongoose.disconnect();
    throw error;
  }
}

async function main() {
  let backend;
  try {
    backend = await startServer();
  } catch (error) {
    const configuration = /^(Configure MONGO_URI|Configure JWT_SECRET|PORT must)/.test(error.message);
    console.error("Backend startup failed:", configuration ? error.message : error.code || error.name,
      error.code === "ISOLATED_OFFLINE_HOST_INVALID" && error.detail ? `(${error.detail})` : "");
    process.exitCode = 1;
    return;
  }
  console.log("MongoDB connected");
  console.log("Backend listening on port", backend.port);

  async function shutdown(source, failed = false) {
    if (failed) process.exitCode = 1;
    try {
      await backend.close();
      console.log("Backend shutdown complete", source);
    } catch (error) {
      console.error("Backend shutdown failed:", error.code || error.name);
      process.exitCode = 1;
    }
  }
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("unhandledRejection", (error) => {
    console.error("Unhandled backend rejection:", error?.code || error?.name || "UnknownError");
    void shutdown("unhandledRejection", true);
  });
  process.once("uncaughtException", (error) => {
    console.error("Uncaught backend exception:", error.code || error.name);
    void shutdown("uncaughtException", true);
  });
}

if (require.main === module) void main();

module.exports = { startServer };
