import { ApiProperty, ApiPropertyOptional, PartialType } from "@nestjs/swagger";
import {
  IsString,
  IsTimeZone,
  Length,
  Matches,
  ValidateIf,
} from "class-validator";

export class CreateVenueDto {
  @ApiProperty({ example: "Eventra Hall" })
  @IsString()
  @Length(1, 150)
  @Matches(/\S/)
  name!: string;

  @ApiProperty({ example: "15 Nguyễn Huệ, TP. Hồ Chí Minh" })
  @IsString()
  @Length(1, 300)
  @Matches(/\S/)
  address!: string;

  @ApiPropertyOptional({ example: "Asia/Ho_Chi_Minh" })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsTimeZone()
  timezone?: string;
}

export class UpdateVenueDto extends PartialType(CreateVenueDto, {
  skipNullProperties: false,
}) {}
