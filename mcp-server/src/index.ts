import "dotenv/config";
import { loadMcpConfig } from "./config.js";
import { GearLoopApiClient } from "./apiClient.js";
import { createMcpHttpServer } from "./httpServer.js";

const config = loadMcpConfig();
const apiClient = new GearLoopApiClient(config);
const { server } = createMcpHttpServer({ config, apiClient });

server.listen(config.port, () => {
  console.log(`GearLoop MCP server running at http://localhost:${config.port}/mcp`);
});

function shutdown(signal: string) {
  console.log(`Received ${signal}. Shutting down GearLoop MCP server...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
