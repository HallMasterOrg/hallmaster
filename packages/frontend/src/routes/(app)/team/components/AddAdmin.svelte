<script lang="ts">
  import { AddUserSchema } from "@hallmaster/backend/schemas";
  import { FingerprintPatternIcon, UserPlusIcon } from "@lucide/svelte";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { addAdmin } from "#lib/remotes/users.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  let issues = $derived(addAdmin.fields.id.issues());
</script>

<form
  {...addAdmin.preflight(AddUserSchema).enhance(async ({ submit, element }) => {
    try {
      if (!(await submit())) return;

      element.reset();
      toaster.success({ title: "Admin added, they can now log in with Discord" });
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
        {...addAdmin.fields.id.as("text")}
        {issues}
      />
    </div>

    <button class="btn preset-filled-primary-500 px-3 py-1.5 text-sm" disabled={!!addAdmin.pending}>
      <UserPlusIcon />
      Add admin
    </button>
  </div>

  {#if issues}
    <p class="text-xs text-error-500" role="alert">{issues[0].message}</p>
  {/if}
</form>
