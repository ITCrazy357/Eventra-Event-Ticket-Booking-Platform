import { ApiProperty, PartialType } from "@nestjs/swagger";
import { IsString, Length, Matches } from "class-validator";

export class CreateCategoryDto {
  @ApiProperty({ example: "Âm nhạc" })
  @IsString()
  @Length(1, 120)
  @Matches(/\S/)
  name!: string;

  @ApiProperty({ example: "live-music" })
  @IsString()
  @Length(1, 120)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto, {
  skipNullProperties: false,
}) {}
