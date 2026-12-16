import { Injectable, NotFoundException } from "@nestjs/common";
import { pageResult, type PageQuery } from "../../common/http/page.query";
import { catalogWrite } from "../../database/catalog-write";
import { PrismaService } from "../../database/prisma.service";
import type { CreateCategoryDto, UpdateCategoryDto } from "./categories.dto";

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(page: PageQuery) {
    const [items, total] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        orderBy: { slug: "asc" },
        skip: page.skip,
        take: page.limit,
      }),
      this.prisma.category.count(),
    ]);
    return pageResult(items, total, page);
  }

  async find(id: string) {
    const category = await this.prisma.category.findUnique({ where: { id } });
    if (!category) throw new NotFoundException("Category not found");
    return category;
  }

  create(data: CreateCategoryDto) {
    return catalogWrite(() => this.prisma.category.create({ data }));
  }

  update(id: string, data: UpdateCategoryDto) {
    return catalogWrite(() =>
      this.prisma.category.update({ where: { id }, data }),
    );
  }

  async remove(id: string): Promise<void> {
    await catalogWrite(() => this.prisma.category.delete({ where: { id } }));
  }
}
