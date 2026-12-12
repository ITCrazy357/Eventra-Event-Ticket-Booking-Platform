import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { EventMediaService } from './event-media.service';
import { EventsQueryService } from './events-query.service';
import { PublicEventQuery } from './events.dto';

@ApiTags('Events')
@Controller('events')
export class PublicEventsController {
  constructor(private readonly events: EventsQueryService, private readonly media: EventMediaService) {}

  @Get()
  list(@Query() query: PublicEventQuery) {
    return this.events.listPublic(query);
  }

  @Get(':slug/banner')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  async banner(@Param('slug') slug: string) {
    return this.media.read(await this.events.findPublicBanner(slug));
  }

  @Get(':slug')
  find(@Param('slug') slug: string) {
    return this.events.findPublic(slug);
  }
}
