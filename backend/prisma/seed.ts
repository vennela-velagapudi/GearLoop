import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const DEMO_BUSINESS_ID = "00000000-0000-4000-8000-000000000001";
const DEMO_OWNER_EMAIL = "owner@gearloop.demo";
const DEV_DEFAULT_DEMO_PASSWORD = "GearLoopDemo!2026";

function isStrongProductionPassword(password: string): boolean {
  return (
    password.length >= 12 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

function resolveDemoOwnerPassword(): string {
  const isProduction = process.env.NODE_ENV === "production";

  if (!isProduction) {
    return process.env.DEMO_OWNER_PASSWORD?.trim() || DEV_DEFAULT_DEMO_PASSWORD;
  }

  if (process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error(
      "Refusing to run demo seed in production. Set ALLOW_DEMO_SEED=true and provide a strong DEMO_OWNER_PASSWORD only if you intentionally want demo seed data."
    );
  }

  const providedPassword = process.env.DEMO_OWNER_PASSWORD?.trim() || "";
  if (!providedPassword) {
    throw new Error(
      "DEMO_OWNER_PASSWORD must be explicitly set when running demo seed in production."
    );
  }

  if (providedPassword === DEV_DEFAULT_DEMO_PASSWORD) {
    throw new Error(
      "Refusing to use the public default demo password in production. Set a unique, strong DEMO_OWNER_PASSWORD."
    );
  }

  if (!isStrongProductionPassword(providedPassword)) {
    throw new Error(
      "DEMO_OWNER_PASSWORD in production must be at least 12 characters and include uppercase, lowercase, number, and symbol characters."
    );
  }

  return providedPassword;
}

async function main() {
  const demoOwnerPassword = resolveDemoOwnerPassword();

  const business = await db.business.upsert({
    where: { id: DEMO_BUSINESS_ID },
    update: {},
    create: {
      id: DEMO_BUSINESS_ID,
      name: "GearLoop Demo Rentals",
      email: DEMO_OWNER_EMAIL,
      phone: "+91 98765 40001",
      address: "42 Indiranagar Studio Row, Bengaluru"
    }
  });

  const existingOwner = await db.user.findUnique({
    where: { email: DEMO_OWNER_EMAIL }
  });

  if (!existingOwner) {
    const passwordHash = await bcrypt.hash(demoOwnerPassword, 12);
    await db.user.create({
      data: {
        businessId: business.id,
        name: "Demo Owner",
        email: DEMO_OWNER_EMAIL,
        passwordHash,
        role: "OWNER"
      }
    });
  }

  const equipmentCount = await db.equipment.count({ where: { businessId: business.id } });
  if (equipmentCount === 0) {
    await db.equipment.createMany({
      data: [
        {
          businessId: business.id,
          name: "Sony A7 IV Camera",
          category: "Photography",
          serialNumber: "CAM-102",
          dailyPrice: 1500,
          deposit: 5000
        },
        {
          businessId: business.id,
          name: "Canon RF 70-200mm Lens",
          category: "Photography",
          serialNumber: "LEN-204",
          dailyPrice: 900,
          deposit: 3000
        },
        {
          businessId: business.id,
          name: "Godox SL60W Light",
          category: "Lighting",
          serialNumber: "LGT-018",
          dailyPrice: 350,
          deposit: 1000
        },
        {
          businessId: business.id,
          name: "DJI RS 4 Pro Gimbal",
          category: "Stabilizers",
          serialNumber: "GMB-310",
          dailyPrice: 700,
          deposit: 2500
        }
      ]
    });
  }

  const customerCount = await db.customer.count({ where: { businessId: business.id } });
  if (customerCount === 0) {
    await db.customer.createMany({
      data: [
        {
          businessId: business.id,
          name: "Meera Nair",
          email: "meera@framecraft.studio",
          phone: "+91 98450 11223"
        },
        {
          businessId: business.id,
          name: "Rohan Verma",
          email: "rohan@vermafilms.in",
          phone: "+91 98111 44556"
        }
      ]
    });
  }

  console.log("Seed completed for", business.name);
}

main()
  .catch((err) => {
    console.error("Seed aborted:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
