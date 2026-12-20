import type { UserRole } from "#prisma/client";

const MANAGER_ROLES: ReadonlySet<UserRole> = new Set(["OWNER", "ADMIN"]);

export function canManage(role: UserRole) {
  return MANAGER_ROLES.has(role);
}
