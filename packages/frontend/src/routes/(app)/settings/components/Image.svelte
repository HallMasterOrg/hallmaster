<script lang="ts">
  import type { ContainerImage } from "@hallmaster/backend/schemas";
  import { Switch } from "@skeletonlabs/skeleton-svelte";
  import { slide } from "svelte/transition";

  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import { getContainerImage, updateBotImage } from "#lib/remotes/bot.remote.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  type Props = { editable: boolean };

  let { editable }: Props = $props();

  const image = getContainerImage();
  const { fields } = updateBotImage;

  let authentication = $state(false);

  function load({ url, username }: ContainerImage) {
    fields.set({ url, username: username ?? "", password: "" });
    authentication = !!username;
  }

  load(await image);
</script>

<form
  {...updateBotImage.enhance(({ submit }) => {
    toaster.promise(submit(), {
      loading: { title: "Saving the image.." },
      success: () => {
        load(image.current!);
        return { title: "Image saved", description: "Redeploy the clusters to apply it" };
      },
      error: toastError,
    });
  })}
  class="flex flex-col gap-3"
>
  <div class="flex flex-col gap-1">
    <div class="input flex items-center gap-1 overflow-hidden">
      <input
        class="grow font-mono text-sm"
        placeholder="ghcr.io/image:tag"
        aria-label="Container image url"
        required
        readonly={!editable}
        {...fields.url.as("text")}
      />
      {#if editable}
        <button
          class="btn btn-sm hover:preset-tonal"
          aria-label="Save the image"
          disabled={!!updateBotImage.pending}
        >
          Save
        </button>
      {/if}
    </div>
    {#if fields.url.issues()?.[0]}
      <p class="text-xs text-error-500" role="alert">{fields.url.issues()![0].message}</p>
    {/if}
  </div>

  <Switch
    checked={authentication}
    disabled={!editable}
    onCheckedChange={(details) => (authentication = details.checked)}
  >
    <Switch.Control>
      <Switch.Thumb />
    </Switch.Control>
    <Switch.Label class="text-sm">Private registry</Switch.Label>
    <Switch.HiddenInput />
  </Switch>

  {#if authentication}
    <div class="grid grid-cols-2 gap-2" transition:slide={{ duration: 150 }}>
      <LabeledInput
        label="Username"
        required
        readonly={!editable}
        {...fields.username.as("text")}
        issues={fields.username.issues()}
      />

      {#if editable}
        <LabeledInput
          label="Password"
          required
          {...fields.password.as("password")}
          issues={fields.password.issues()}
        />
      {/if}
    </div>
  {/if}
</form>
