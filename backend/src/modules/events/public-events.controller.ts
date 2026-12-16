import { Controller, Get, Header, Param, Query, Res } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { EventMediaService } from "./event-media.service";
import { EventsQueryService } from "./events-query.service";
import { PublicEventQuery } from "./events.dto";

@ApiTags("Events")
@Controller("events")
export class PublicEventsController {
  constructor(
    private readonly events: EventsQueryService,
    private readonly media: EventMediaService,
  ) {}

  @Get()
  async list(
    @Query() query: PublicEventQuery,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { data, cache } = await this.events.listPublic(query);
    response.setHeader("X-Catalog-Cache", cache);
    return data;
  }

  @Get(":slug/banner")
  @Header("Cross-Origin-Resource-Policy", "cross-origin")
  @Header("X-Content-Type-Options", "nosniff")
  @Header("Cache-Control", "no-store")
  async banner(@Param("slug") slug: string) {
    return this.media.read(await this.events.findPublicBanner(slug));
  }

  @Get(":slug")
  find(@Param("slug") slug: string) {
    return this.events.findPublic(slug);
  }
}
