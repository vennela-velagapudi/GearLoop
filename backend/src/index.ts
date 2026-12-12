import "dotenv/config";
import { loadConfig } from "./config";
import { prisma } from "./db";
import { createApp } from "./app";

const config = loadConfig();
const app = createApp({ db: prisma, config });

const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(`GearLoop API listening on port ${config.port} (${config.nodeEnv})`);
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down GearLoop API...`);

  const forceExitTimer = setTimeout(() => {
    console.error("Graceful shutdown timed out; forcing exit.");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(async () => {
    try {
      await prisma.$disconnect();
      process.exit(0);
    } catch (err) {
      console.error("Error disconnecting Prisma:", err);
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
