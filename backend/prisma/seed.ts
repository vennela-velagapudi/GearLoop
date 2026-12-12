import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

async function main() {
  const business = await db.business.upsert({
    where: { id: "00000000-0000-4000-8000-000000000001" },
    update: {},
    create: { id: "00000000-0000-4000-8000-000000000001", name: "GearLoop Demo Rentals" }
  });
  const count = await db.equipment.count({ where: { businessId: business.id } });
  if (count === 0) {
    await db.equipment.createMany({ data: [
      { businessId: business.id, name: "Sony A7 IV Camera", category: "Photography", serialNumber: "CAM-102", dailyPrice: 1500, deposit: 5000 },
      { businessId: business.id, name: "Canon RF 70-200mm Lens", category: "Photography", serialNumber: "LEN-204", dailyPrice: 900, deposit: 3000 },
      { businessId: business.id, name: "Godox SL60W Light", category: "Lighting", serialNumber: "LGT-018", dailyPrice: 350, deposit: 1000 }
    ]});
  }
  console.log("Seed completed for", business.name);
}
main().finally(() => db.$disconnect());
