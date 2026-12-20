import prisma from "#lib/database";
import { Prisma, type User, type UserRole } from "#prisma/client";

class OwnershipRollback extends Error {}

export default class UserRepository {
  static async count() {
    return prisma.user.count();
  }

  static async create(data: Prisma.UserCreateInput) {
    return prisma.user.create({ data });
  }

  static async createOwner(data: Omit<Prisma.UserCreateInput, "role">) {
    try {
      return await prisma.user.create({ data: { ...data, role: "OWNER" } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        return null;

      throw error;
    }
  }

  static async createMembers(
    data: (Prisma.UserCreateManyInput & { role: Exclude<UserRole, "OWNER"> })[],
  ) {
    return prisma.user.createManyAndReturn({ data, skipDuplicates: true });
  }

  static async findById(id: User["id"]) {
    return prisma.user.findUnique({ where: { id } });
  }

  static async findMany() {
    return prisma.user.findMany({ orderBy: [{ role: "asc" }, { createdAt: "asc" }] });
  }

  static async update({ id, ...data }: Prisma.UserUpdateInput & Pick<User, "id">) {
    return prisma.user.update({ where: { id }, data });
  }

  static async updateMemberRole(id: User["id"], role: Exclude<UserRole, "OWNER">) {
    const users = await prisma.user.updateManyAndReturn({
      where: { id, role: { not: "OWNER" } },
      data: { role },
    });

    return users.at(0) ?? null;
  }

  static async deleteMemberById(id: User["id"]) {
    const { count } = await prisma.user.deleteMany({ where: { id, role: { not: "OWNER" } } });

    return count > 0;
  }

  static async transferOwnership(
    from: User["id"],
    to: User["id"],
  ): Promise<"transferred" | "not-owner" | "not-admin"> {
    try {
      return await prisma.$transaction(async (tx) => {
        const demoted = await tx.user.updateMany({
          where: { id: from, role: "OWNER" },
          data: { role: "ADMIN" },
        });
        if (demoted.count === 0) return "not-owner";

        const promoted = await tx.user.updateMany({
          where: { id: to, role: "ADMIN" },
          data: { role: "OWNER" },
        });
        if (promoted.count === 0) throw new OwnershipRollback();

        return "transferred";
      });
    } catch (error) {
      if (error instanceof OwnershipRollback) return "not-admin";
      throw error;
    }
  }
}
