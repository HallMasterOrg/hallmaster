import type { ActivityGroup } from "@hallmaster/backend/schemas";
import {
  ContainerIcon,
  LogInIcon,
  RocketIcon,
  SettingsIcon,
  UsersIcon,
  type LucideIcon,
} from "@lucide/svelte";

const activityGroups: Record<ActivityGroup, { label: string; icon: LucideIcon }> = {
  clusters: { label: "Clusters", icon: ContainerIcon },
  deploys: { label: "Deploys", icon: RocketIcon },
  settings: { label: "Settings", icon: SettingsIcon },
  team: { label: "Team", icon: UsersIcon },
  "sign-ins": { label: "Sign-ins", icon: LogInIcon },
};

export default activityGroups;
