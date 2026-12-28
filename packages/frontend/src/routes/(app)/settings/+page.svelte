<script lang="ts">
  import {
    ActivityIcon,
    BracesIcon,
    ContainerIcon,
    GaugeIcon,
    HeartPulseIcon,
    NetworkIcon,
    RotateCwIcon,
    VariableIcon,
    WebhookIcon,
  } from "@lucide/svelte";
  import { Switch } from "@skeletonlabs/skeleton-svelte";
  import { slide } from "svelte/transition";

  import BoundaryFailed from "#lib/components/BoundaryFailed.svelte";
  import LabeledInput from "#lib/components/LabeledInput.svelte";
  import Section from "#lib/components/Section.svelte";
  import { getUser } from "#lib/remotes/auth.remote.ts";
  import { getContainerImage, updateBotImage, updateBotToken } from "#lib/remotes/bot.remote.ts";
  import canEdit from "#lib/utils/canEdit.ts";
  import toaster from "#lib/utils/toaster.ts";
  import toastError from "#lib/utils/toastError.ts";

  import EnvironmentNames from "./components/EnvironmentNames.svelte";
  import EnvironmentVariables from "./components/EnvironmentVariables.svelte";
  import Healthcheck from "./components/Healthcheck.svelte";
  import Networks from "./components/Networks.svelte";
  import RedeployClusters from "./components/RedeployClusters.svelte";
  import Resources from "./components/Resources.svelte";
  import Restarts from "./components/Restarts.svelte";
  import StatusPage from "./components/StatusPage.svelte";
  import WebhookToken from "./components/WebhookToken.svelte";

  let user = $derived(await getUser());
  let editable = $derived(canEdit(user));

  const needsRedeploy = (title: string) => ({
    title,
    description: "Redeploy the clusters to apply it",
  });
</script>

{#snippet issue(issues: { message: string }[] | undefined)}
  {#if issues?.[0]}
    <p class="text-xs text-error-500" role="alert">{issues[0].message}</p>
  {/if}
{/snippet}

<header class="pb-5">
  <svelte:boundary>
    <RedeployClusters {editable} />

    {#snippet pending()}
      <div class="ml-auto h-8 placeholder w-44 animate-pulse"></div>
    {/snippet}
  </svelte:boundary>
</header>

<Section title="Image" icon={ContainerIcon} hint="What the clusters run">
  <svelte:boundary>
    <form
      {...updateBotImage.enhance(({ submit, element }) => {
        toaster.promise(submit(), {
          loading: { title: "Saving the image.." },
          success: () => {
            element.reset();
            return needsRedeploy("Image saved");
          },
          error: toastError,
        });
      })}
      class="flex flex-col gap-3"
    >
      {const defaultValues = await getContainerImage()}
      {let authentication = $state(!!defaultValues.username)}

      <div class="flex flex-col gap-1">
        <div class="input flex items-center gap-1 overflow-hidden">
          <input
            class="grow font-mono text-sm"
            placeholder="ghcr.io/image:tag"
            aria-label="Container image url"
            required
            readonly={!editable}
            {...updateBotImage.fields.url.as("text", defaultValues.url)}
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
        {@render issue(updateBotImage.fields.url.issues())}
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
            {...updateBotImage.fields.username.as("text", defaultValues.username ?? "")}
            issues={updateBotImage.fields.username.issues()}
          />

          {#if editable}
            <LabeledInput
              label="Password"
              required
              {...updateBotImage.fields.password.as("password")}
              issues={updateBotImage.fields.password.issues()}
            />
          {/if}
        </div>
      {/if}
    </form>

    {#snippet pending()}
      <div class="h-10 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

{#if editable}
  <Section title="Bot token" icon={BracesIcon} hint="Developer portal › Bot">
    <form
      {...updateBotToken.enhance(({ submit, element }) => {
        toaster.promise(submit(), {
          loading: { title: "Saving the token.." },
          success: () => {
            element.reset();
            return needsRedeploy("Token saved");
          },
          error: toastError,
        });
      })}
      class="flex flex-col gap-1"
    >
      <div class="input flex items-center gap-1 overflow-hidden">
        <input
          class="grow font-mono text-sm"
          placeholder="Paste a new token to replace the saved one"
          aria-label="Bot token"
          autocomplete="off"
          required
          {...updateBotToken.fields.token.as("password")}
        />
        <button
          class="btn btn-sm hover:preset-tonal"
          aria-label="Save the bot token"
          disabled={!!updateBotToken.pending}
        >
          Save
        </button>
      </div>
      {@render issue(updateBotToken.fields.token.issues())}
    </form>
  </Section>
{/if}

<Section title="Environment" icon={VariableIcon} hint="Passed to every cluster">
  <svelte:boundary>
    {#if editable}
      <EnvironmentVariables />
    {:else}
      <EnvironmentNames />
    {/if}

    {#snippet pending()}
      <div class="h-20 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Networks" icon={NetworkIcon} hint="Docker networks every cluster joins">
  <svelte:boundary>
    <Networks editable={user.role === "OWNER"} />

    {#snippet pending()}
      <div class="h-20 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Resources" icon={GaugeIcon} hint="Memory and CPU each cluster can use">
  <svelte:boundary>
    <Resources {editable} />

    {#snippet pending()}
      <div class="h-20 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Healthcheck" icon={HeartPulseIcon} hint="When a deployed cluster counts as ready">
  <svelte:boundary>
    <Healthcheck {editable} />

    {#snippet pending()}
      <div class="h-28 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Restarts" icon={RotateCwIcon} hint="When a cluster stops on its own">
  <svelte:boundary>
    <Restarts {editable} />

    {#snippet pending()}
      <div class="h-14 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="CI deploys" icon={WebhookIcon} hint="Deploy a new image tag from your CI">
  <svelte:boundary>
    <WebhookToken {editable} />

    {#snippet pending()}
      <div class="h-10 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>

<Section title="Status page" icon={ActivityIcon} hint="A public page for your bot's users">
  <svelte:boundary>
    <StatusPage {editable} />

    {#snippet pending()}
      <div class="h-40 placeholder animate-pulse"></div>
    {/snippet}

    {#snippet failed(error, reset)}
      <BoundaryFailed {error} {reset} />
    {/snippet}
  </svelte:boundary>
</Section>
