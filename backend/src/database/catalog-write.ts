import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';

export async function catalogWrite<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException('A record with these values already exists');
      if (error.code === 'P2003') throw new ConflictException('A related resource is missing or still in use');
      if (error.code === 'P2025') throw new NotFoundException('Resource not found');
    }
    throw error;
  }
}
