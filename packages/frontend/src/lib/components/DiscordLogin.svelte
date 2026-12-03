<script lang="ts">
  import { page } from "$app/state";
  import { ChevronRightIcon, TriangleAlertIcon } from "@lucide/svelte";

  import { isLoginError, loginErrors } from "#lib/loginErrors.ts";

  let error = $derived(page.url.searchParams.get("error"));
</script>

{#if isLoginError(error)}
  <p class="flex items-center gap-2 card preset-tonal-error p-3 text-xs" role="alert">
    <TriangleAlertIcon class="size-elem-base shrink-0" />
    {loginErrors[error]}
  </p>
{/if}

<a class="btn preset-filled-primary-500 text-sm" href="/login/discord" data-sveltekit-reload>
  Continue with Discord
  <ChevronRightIcon />
</a>
