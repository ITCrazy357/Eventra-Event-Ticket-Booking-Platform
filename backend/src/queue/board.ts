import "dotenv/config";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import express from "express";
import { validateEnvironment } from "../config/environment";
import { createQueueRedis, createQueues, queuePrefix } from "./queues";

const config = validateEnvironment(process.env);
const port = Number(process.env.QUEUE_BOARD_PORT ?? 3001);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("Invalid QUEUE_BOARD_PORT");

const connection = createQueueRedis(config);
connection.on("error", () => undefined);
const queues = Object.values(
  createQueues(connection, queuePrefix(config.DATABASE_URL)),
);
for (const queue of queues) queue.on("error", () => undefined);

const basePath = "/queues";
const adapter = new ExpressAdapter().setBasePath(basePath);
createBullBoard({
  serverAdapter: adapter,
  queues: queues.map(
    (queue) => new BullMQAdapter(queue, { readOnlyMode: true }),
  ),
});
const app = express();
app.use(basePath, adapter.getRouter());
const server = app.listen(port, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address !== "string")
    console.log(`Bull Board at http://127.0.0.1:${address.port}${basePath}`);
});
server.once("error", (error) => {
  connection.disconnect();
  console.error(error.message);
  process.exitCode = 1;
});
function stop(): void {
  server.close(() => {
    void Promise.allSettled(queues.map((queue) => queue.close())).then(() =>
      connection.disconnect(),
    );
  });
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
