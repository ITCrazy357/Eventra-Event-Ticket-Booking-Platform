import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import {
  IsInt,
  IsISO8601,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from "class-validator";

const POSTGRES_INT_MAX = 2_147_483_647;
const TIMEZONE_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;

export class CreateTicketTypeDto {
  @ApiProperty({ example: "Standard" })
  @IsString()
  @Length(1, 120)
  @Matches(/\S/)
  name!: string;

  @ApiProperty({
    example: "150000",
    description: "Price in VND as an integer string",
  })
  @IsString()
  @Matches(/^(?:0|[1-9]\d{0,18})$/)
  price!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(POSTGRES_INT_MAX)
  capacity!: number;

  @ApiPropertyOptional({ minimum: 1, default: 4 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(POSTGRES_INT_MAX)
  maxPerOrder?: number;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  saleStartsAt!: string;

  @ApiProperty({ format: "date-time" })
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(TIMEZONE_SUFFIX)
  saleEndsAt!: string;
}

export class UpdateTicketTypeDto extends PartialType(CreateTicketTypeDto, {
  skipNullProperties: false,
}) {}
