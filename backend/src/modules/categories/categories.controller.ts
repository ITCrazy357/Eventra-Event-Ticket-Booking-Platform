import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { PageQuery } from "../../common/http/page.query";
import { RoleName } from "../../generated/prisma/client";
import { AccessTokenGuard } from "../auth/access/access-token";
import { Roles, RolesGuard } from "../auth/access/roles.guard";
import { CreateCategoryDto, UpdateCategoryDto } from "./categories.dto";
import { CategoriesService } from "./categories.service";

@ApiTags("Categories")
@Controller("categories")
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Query() page: PageQuery) {
    return this.categories.list(page);
  }

  @Get(":id")
  find(@Param("id", ParseUUIDPipe) id: string) {
    return this.categories.find(id);
  }

  @Post()
  @ApiBearerAuth()
  @UseGuards(AccessTokenGuard, RolesGuard)
  @Roles([RoleName.ADMIN])
  create(@Body() body: CreateCategoryDto) {
    return this.categories.create(body);
  }

  @Patch(":id")
  @ApiBearerAuth()
  @UseGuards(AccessTokenGuard, RolesGuard)
  @Roles([RoleName.ADMIN])
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: UpdateCategoryDto,
  ) {
    return this.categories.update(id, body);
  }

  @Delete(":id")
  @ApiBearerAuth()
  @UseGuards(AccessTokenGuard, RolesGuard)
  @Roles([RoleName.ADMIN])
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.categories.remove(id);
  }
}
