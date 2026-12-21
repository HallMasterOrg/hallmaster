import { describeRoute, type DescribeRouteOptions } from "hono-openapi";
import { createMiddleware } from "hono/factory";

import type { User } from "#prisma/client";
import type { ActivityAction, ActivityDetails } from "#schemas/activity.schema";
import ActivityService, {
  type ActivityActorInput,
  type ActivityTargetInput,
} from "#services/activity.service";

export const ACTIVITY_EXTENSION = "x-activity";

export type ActivityNote<A extends ActivityAction> = {
  action?: A;
  target?: ActivityTargetInput;
  details?: ActivityDetails<A>;
};

type ActivityEnv<A extends ActivityAction> = {
  Variables: { activity?: ActivityNote<A>; user?: User };
};

export default function activity<const A extends ActivityAction>(
  actions: A | readonly [A, ...A[]],
  { actor }: { actor?: "CI" } = {},
) {
  const declared: readonly A[] = typeof actions === "string" ? [actions] : actions;
  const documentation: DescribeRouteOptions & Record<typeof ACTIVITY_EXTENSION, readonly A[]> = {
    [ACTIVITY_EXTENSION]: declared,
  };

  return [
    describeRoute(documentation),
    createMiddleware<ActivityEnv<A>>(async (c, next) => {
      await next();
      if (c.error !== undefined || !c.res.ok) return;

      const note = c.get("activity");
      const action = note?.action ?? (declared.length === 1 ? declared[0] : undefined);
      const user = c.get("user");
      const recordedActor: ActivityActorInput | undefined =
        actor === "CI" ? { kind: "CI" } : user && { kind: "USER", user };

      try {
        if (action === undefined || !declared.includes(action)) {
          throw new Error(`${c.req.method} ${c.req.path} did not say which action it did`);
        }
        if (recordedActor === undefined) {
          throw new Error(`${c.req.method} ${c.req.path} has no actor to record`);
        }

        await ActivityService.record({
          actor: recordedActor,
          action,
          target: note?.target,
          details: note?.details,
        });
      } catch (error) {
        console.error("Could not record the activity", error);
      }
    }),
  ] as const;
}
