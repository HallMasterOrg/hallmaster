<script lang="ts">
  import { Switch } from "@skeletonlabs/skeleton-svelte";

  import { getRestartSettings, updateRestartSettings } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const settings = getRestartSettings();

  function toggle(autoRestart: boolean) {
    toaster.promise(updateRestartSettings({ autoRestart }), {
      loading: { title: "Saving the setting.." },
      success: { title: autoRestart ? "Automatic restart on" : "Automatic restart off" },
      error: toastError,
    });
  }
</script>

<Switch
  checked={(await settings).autoRestart}
  disabled={!editable || !!updateRestartSettings.pending}
  onCheckedChange={({ checked }) => toggle(checked)}
>
  <Switch.Control>
    <Switch.Thumb />
  </Switch.Control>
  <Switch.Label class="text-sm">Restart the clusters automatically</Switch.Label>
  <Switch.HiddenInput />
</Switch>
<p class="text-xs text-surface-700-300">
  A cluster that crashes, or that was running before the machine rebooted, starts again.
</p>
