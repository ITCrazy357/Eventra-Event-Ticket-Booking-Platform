import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, RoleName } from '../generated/prisma/client';

const categories = [
  { slug: 'music', name: 'Âm nhạc' },
  { slug: 'sports', name: 'Thể thao' },
  { slug: 'conferences', name: 'Hội nghị' },
  { slug: 'workshops', name: 'Workshop' },
];

async function seed(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to seed the database');
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const [roles, eventCategories] = await prisma.$transaction([
      prisma.role.createMany({
        data: Object.values(RoleName).map((name) => ({ name })),
        skipDuplicates: true,
      }),
      prisma.category.createMany({ data: categories, skipDuplicates: true }),
    ]);
    console.log(`Seed complete. Added ${roles.count} roles and ${eventCategories.count} categories.`);
  } finally {
    await prisma.$disconnect();
  }
}

void seed().catch(() => {
  console.error('Database seed failed. Verify the connection and apply migrations before seeding.');
  process.exitCode = 1;
});
