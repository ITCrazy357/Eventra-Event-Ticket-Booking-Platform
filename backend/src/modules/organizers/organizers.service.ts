import { ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service";
import {
  OrganizerMemberRole,
  RoleName,
  type Prisma,
} from "../../generated/prisma/client";
import type { AuthenticatedUser } from "../auth/access/access-token";

@Injectable()
export class OrganizersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAccessible(organizerId: string, user: AuthenticatedUser) {
    const scope = user.roles.includes(RoleName.ADMIN)
      ? {}
      : {
          OR: [
            { ownerId: user.id },
            { members: { some: { userId: user.id } } },
          ],
        };

    const organizer = await this.prisma.organizer.findFirst({
      where: { id: organizerId, ...scope },
      select: { id: true, name: true, slug: true },
    });
    if (!organizer) throw new ForbiddenException("Organizer is unavailable");
    return organizer;
  }

  async assertManaged(
    organizerId: string,
    user: AuthenticatedUser,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (
      !user.roles.includes(RoleName.ADMIN) &&
      !user.roles.includes(RoleName.ORGANIZER)
    ) {
      throw new ForbiddenException("Organizer management is unavailable");
    }

    const scope = user.roles.includes(RoleName.ADMIN)
      ? {}
      : {
          OR: [
            { ownerId: user.id },
            {
              members: {
                some: { userId: user.id, role: OrganizerMemberRole.MANAGER },
              },
            },
          ],
        };
    const organizer = await db.organizer.findFirst({
      where: { id: organizerId, ...scope },
      select: { id: true },
    });
    if (!organizer)
      throw new ForbiddenException("Organizer management is unavailable");
  }
}
