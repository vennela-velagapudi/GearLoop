import "dotenv/config";
import { loadConfig } from "./config";
import { prisma } from "./db";
import { createApp } from "./app";

const config = loadConfig();
const app = createApp({ db: prisma, config });

const server = app.listen(config.port, () => {
  console.log(`GearLoop API running at http://localhost:${config.port}`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}. Shutting down GearLoop API...`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
