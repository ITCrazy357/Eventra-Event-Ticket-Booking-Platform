import pino, { type DestinationStream } from "pino";

export function createLogger(service: "api" | "worker", destination?: DestinationStream) {
  return pino({ base: { service } }, destination ?? pino.multistream([
    { level: "info", stream: process.stdout },
    { level: "error", stream: process.stderr },
  ], { dedupe: true }));
}
