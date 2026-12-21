import type { User } from "@hallmaster/backend/schemas";

export default function canEdit(user: User) {
  return user.role === "OWNER" || user.role === "ADMIN";
}
