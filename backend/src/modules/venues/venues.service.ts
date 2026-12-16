import { Injectable, NotFoundException } from "@nestjs/common";
import { pageResult, type PageQuery } from "../../common/http/page.query";
import { catalogWrite } from "../../database/catalog-write";
import { PrismaService } from "../../database/prisma.service";
import type { AuthenticatedUser } from "../auth/access/access-token";
import { OrganizersService } from "../organizers/organizers.service";
import type { CreateVenueDto, UpdateVenueDto } from "./venues.dto";

@Injectable()
export class VenuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizers: OrganizersService,
  ) {}

  async list(organizerId: string, user: AuthenticatedUser, page: PageQuery) {
    await this.organizers.assertManaged(organizerId, user);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.venue.findMany({
        where: { organizerId },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: page.skip,
        take: page.limit,
      }),
      this.prisma.venue.count({ where: { organizerId } }),
    ]);
    return pageResult(items, total, page);
  }

  async find(organizerId: string, id: string, user: AuthenticatedUser) {
    await this.organizers.assertManaged(organizerId, user);
    const venue = await this.prisma.venue.findUnique({
      where: { id, organizerId },
    });
    if (!venue) throw new NotFoundException("Venue not found");
    return venue;
  }

  async create(
    organizerId: string,
    user: AuthenticatedUser,
    data: CreateVenueDto,
  ) {
    await this.organizers.assertManaged(organizerId, user);
    return catalogWrite(() =>
      this.prisma.venue.create({ data: { ...data, organizerId } }),
    );
  }

  async update(
    organizerId: string,
    id: string,
    user: AuthenticatedUser,
    data: UpdateVenueDto,
  ) {
    await this.organizers.assertManaged(organizerId, user);
    return catalogWrite(() =>
      this.prisma.venue.update({ where: { id, organizerId }, data }),
    );
  }

  async remove(
    organizerId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.organizers.assertManaged(organizerId, user);
    await catalogWrite(() =>
      this.prisma.venue.delete({ where: { id, organizerId } }),
    );
  }
}
