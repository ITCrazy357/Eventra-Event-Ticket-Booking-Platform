import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import {
  IsEnum,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from "class-validator";
import { PageQuery } from "../../common/http/page.query";
import { EventStatus } from "../../generated/prisma/client";

const TIMEZONE_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
export const PUBLIC_EVENT_STATUSES = [
  EventStatus.PUBLISHED,
  EventStatus.ON_SALE,
  EventStatus.COMPLETED,
];

export class CreateEventDto {
  @ApiProperty()
  @IsString()
  @Length(1, 180)
  @Matches(/\S/)
  title!: string;

  @ApiProperty({ example: "eventra-live" })
  @IsString()
  @Length(1, 160)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4_000)
  description?: string | null;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  venueId!: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  startsAt!: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  endsAt!: string;
}

export class UpdateEventDto extends PartialType(CreateEventDto, {
  skipNullProperties: false,
}) {}

export class EventReviewDto {
  @ApiProperty({ enum: ["approve", "reject"] })
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 500)
  @Matches(/\S/)
  reason?: string;
}

class EventQuery extends PageQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Matches(/\S/)
  q?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  from?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  to?: string;
}

export class PublicEventQuery extends EventQuery {
  @ApiPropertyOptional({ enum: PUBLIC_EVENT_STATUSES })
  @IsOptional()
  @IsIn(PUBLIC_EVENT_STATUSES)
  status?: EventStatus;

  @ApiPropertyOptional({
    description:
      "Use start for the first cursor page, then use nextCursor from the response",
  })
  @IsOptional()
  @Matches(/^(?:start|[A-Za-z0-9_-]{1,100})$/)
  cursor?: string;
}

export class ManagedEventQuery extends EventQuery {
  @ApiPropertyOptional({ enum: EventStatus })
  @IsOptional()
  @IsEnum(EventStatus)
  status?: EventStatus;
}
