<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { ActivityGroupSchema, type ActivityQuery } from "@hallmaster/backend/schemas";

  import { getActivityActors } from "#lib/remotes/activity.remote.ts";
  import activityGroups from "#lib/utils/activityGroups.ts";

  let { actor, group }: Pick<ActivityQuery, "actor" | "group"> = $props();

  function filter(name: "actor" | "group", value: string) {
    const params = new URLSearchParams(page.url.search);
    if (value === "") {
      params.delete(name);
    } else {
      params.set(name, value);
    }

    void goto(params.size === 0 ? page.url.pathname : `?${params}`, {
      replace: true,
      reset: false,
    });
  }
</script>

<div class="grid gap-2 sm:grid-cols-2">
  <label class="label">
    <span class="label-text">Member</span>
    <select
      class="select"
      value={actor ?? ""}
      onchange={(event) => filter("actor", event.currentTarget.value)}
    >
      <option value="">Everyone</option>
      {#each await getActivityActors() as { kind, id, name } (id ?? kind)}
        <option value={id ?? kind}>{name}</option>
      {/each}
    </select>
  </label>

  <label class="label">
    <span class="label-text">Actions</span>
    <select
      class="select"
      value={group ?? ""}
      onchange={(event) => filter("group", event.currentTarget.value)}
    >
      <option value="">All actions</option>
      {#each ActivityGroupSchema.options as option (option)}
        <option value={option}>{activityGroups[option].label}</option>
      {/each}
    </select>
  </label>
</div>
