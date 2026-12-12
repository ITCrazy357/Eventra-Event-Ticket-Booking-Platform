import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/access-token';
import { PrismaService } from '../database/prisma.service';
import { RoleName } from '../generated/prisma/client';

@Injectable()
export class OrganizersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAccessible(organizerId: string, user: AuthenticatedUser) {
    const scope = user.roles.includes(RoleName.ADMIN)
      ? {}
      : { OR: [{ ownerId: user.id }, { members: { some: { userId: user.id } } }] };

    const organizer = await this.prisma.organizer.findFirst({
      where: { id: organizerId, ...scope },
      select: { id: true, name: true, slug: true },
    });
    if (!organizer) throw new ForbiddenException('Organizer is unavailable');
    return organizer;
  }
}
