import { buildServer } from "./app.mjs";

const app = await buildServer();

try {
  await app.listen({ host: app.frameboost.config.host, port: app.frameboost.config.port });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

const shutdown = async () => {
  await app.close();
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
