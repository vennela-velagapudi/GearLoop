import "dotenv/config";
import { loadMcpConfig } from "./config.js";
import { GearLoopApiClient } from "./apiClient.js";
import { createMcpHttpServer } from "./httpServer.js";

const config = loadMcpConfig();
const apiClient = new GearLoopApiClient(config);
const { server } = createMcpHttpServer({ config, apiClient });

server.listen(config.port, "0.0.0.0", () => {
  console.log(`GearLoop MCP server listening on port ${config.port} (${config.nodeEnv})`);
});

let shuttingDown = false;

function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}. Shutting down GearLoop MCP server...`);

  const forceExitTimer = setTimeout(() => {
    console.error("MCP graceful shutdown timed out; forcing exit.");
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
