<script lang="ts">
  import { AddUserSchema, type MemberRole } from "@hallmaster/backend/schemas";
  import { FingerprintPatternIcon, UserPlusIcon } from "@lucide/svelte";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { addMember } from "#lib/remotes/users.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import RoleControl from "./RoleControl.svelte";

  let role = $state<MemberRole>("ADMIN");
  let issues = $derived(addMember.fields.id.issues());
</script>

<form
  {...addMember.preflight(AddUserSchema).enhance(async ({ submit, element }) => {
    try {
      if (!(await submit())) return;

      const added = addMember.result?.role === "VIEWER" ? "Viewer" : "Admin";
      element.reset();
      role = "ADMIN";
      toaster.success({ title: `${added} added, they can now log in with Discord` });
    } catch (error) {
      toaster.error(toastError(error));
    }
  })}
  class="flex flex-col gap-2 card preset-filled-surface-100-900 p-4"
>
  <div class="flex items-end gap-2">
    <div class="grow">
      <LabeledInput
        label="Discord user ID"
        icon={FingerprintPatternIcon}
        placeholder="123456789012345678"
        inputmode="numeric"
        autocomplete="off"
        required
        {...addMember.fields.id.as("text")}
        {issues}
      />
    </div>

    <div class="shrink-0 pb-1">
      <RoleControl
        bind:value={role}
        label="Role"
        name={addMember.fields.role.as("radio", role).name}
      />
    </div>

    <button
      class="btn preset-filled-primary-500 px-3 py-1.5 text-sm"
      disabled={!!addMember.pending}
    >
      <UserPlusIcon />
      Add member
    </button>
  </div>

  {#if issues}
    <p class="text-xs text-error-500" role="alert">{issues[0].message}</p>
  {/if}
</form>
