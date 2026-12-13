import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

export async function reserveTickets(tx: Prisma.TransactionClient, ticketTypeId: string, quantity: number): Promise<void> {
  const changed = await tx.$executeRaw`
    UPDATE ticket_inventory
    SET reserved = reserved + ${quantity}::integer
    WHERE ticket_type_id = ${ticketTypeId}::uuid AND capacity::bigint - reserved - sold >= ${quantity}
  `;
  if (changed !== 1) {
    throw new ConflictException({ code: 'SOLD_OUT', message: 'Not enough tickets available', error: 'Conflict' });
  }
}

export async function releaseReservedTickets(tx: Prisma.TransactionClient, ticketTypeId: string, quantity: number): Promise<void> {
  const changed = await tx.ticketInventory.updateMany({
    where: { ticketTypeId, reserved: { gte: quantity } },
    data: { reserved: { decrement: quantity } },
  });
  if (changed.count !== 1) throw new ConflictException('Reserved tickets require reconciliation');
}

export async function confirmReservedTickets(tx: Prisma.TransactionClient, ticketTypeId: string, quantity: number): Promise<void> {
  const changed = await tx.ticketInventory.updateMany({
    where: { ticketTypeId, reserved: { gte: quantity } },
    data: { reserved: { decrement: quantity }, sold: { increment: quantity } },
  });
  if (changed.count !== 1) throw new ConflictException('Reserved tickets require reconciliation');
}
