import { BadRequestException } from "@nestjs/common";

type Position = { startsAt: Date; id: string };

export function encodeCatalogCursor({ startsAt, id }: Position): string {
  return Buffer.from(`${startsAt.toISOString()}|${id}`).toString("base64url");
}

export function decodeCatalogCursor(cursor: string): Position | undefined {
  if (cursor === "start") return undefined;
  const [time, id] = Buffer.from(cursor, "base64url")
    .toString("utf8")
    .split("|");
  const startsAt = new Date(time);
  if (
    Number.isNaN(startsAt.getTime()) ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ||
    encodeCatalogCursor({ startsAt, id }) !== cursor
  ) {
    throw new BadRequestException("Invalid event cursor");
  }
  return { startsAt, id };
}
