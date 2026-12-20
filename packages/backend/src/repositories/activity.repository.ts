import prisma from "#lib/database";
import type { Activity, Prisma } from "#prisma/client";

export type ActivityActorRow = Pick<
  Activity,
  "actorKind" | "actorId" | "actorName" | "actorAvatar"
>;

export default class ActivityRepository {
  public static async create(data: Prisma.ActivityCreateInput) {
    return prisma.activity.create({ data });
  }

  public static async findMany({
    where,
    cursor,
    limit,
  }: {
    where: Prisma.ActivityWhereInput;
    cursor?: Activity["id"];
    limit: number;
  }) {
    return prisma.activity.findMany({
      where,
      orderBy: [{ at: "desc" }, { id: "desc" }],
      take: limit,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });
  }

  public static async findActors() {
    return prisma.$queryRaw<ActivityActorRow[]>`
      SELECT "actorKind", "actorId", "actorName", "actorAvatar"
      FROM (
        SELECT DISTINCT ON ("actor_kind", "actor_id")
          "actor_kind" AS "actorKind",
          "actor_id" AS "actorId",
          "actor_name" AS "actorName",
          "actor_avatar" AS "actorAvatar",
          "at"
        FROM "activity"
        ORDER BY "actor_kind", "actor_id", "at" DESC
      ) AS "actors"
      ORDER BY "at" DESC
    `;
  }

  public static async deleteManyBefore(date: Date) {
    return prisma.activity.deleteMany({ where: { at: { lt: date } } });
  }
}
