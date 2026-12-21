<script lang="ts">
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <meta name="color-scheme" content="light dark" />
</svelte:head>

<div class="status-page min-h-dvh bg-(--page) text-(--ink) antialiased">
  {@render children()}
</div>

<style>
  .status-page {
    --page: #ffffff;
    --ink: #16181d;
    --muted: #5f6672;
    --faint: #8a909b;
    --line: #e6e8ec;
    --field: #ffffff;
    --empty: #e4e6ea;
    --ok: #1f9d57;
    --warn: #d4860b;
    --down: #d93a3a;
    --info: #2f6fe0;
    --ok-bar: #3fb46f;
    --warn-bar: #f0b232;
    --down-bar: #e5534b;
    --info-bar: #5b8def;
    --ok-fill: #188a4b;
    --warn-fill: #b8700a;
    --down-fill: #cc3434;
    --info-fill: #2563d9;
    --ok-soft: #e9f6ef;
    --warn-soft: #fdf4e1;
    --down-soft: #fdecec;
    --info-soft: #eaf0fd;

    color-scheme: light;
    font-family:
      ui-sans-serif,
      system-ui,
      -apple-system,
      "Segoe UI",
      Roboto,
      "Helvetica Neue",
      Arial,
      sans-serif;
    font-feature-settings: "tnum";
  }

  @media (prefers-color-scheme: dark) {
    .status-page {
      --page: #101114;
      --ink: #eceef2;
      --muted: #a3a8b3;
      --faint: #7d838e;
      --line: #25272d;
      --field: #16171b;
      --empty: #2a2c33;
      --ok: #3fbf72;
      --warn: #e5a53a;
      --down: #f0605a;
      --info: #6b9bf5;
      --ok-bar: #34a865;
      --warn-bar: #d9a033;
      --down-bar: #e0524b;
      --info-bar: #4f7fd8;
      --ok-soft: #14261c;
      --warn-soft: #2b2313;
      --down-soft: #2f1718;
      --info-soft: #162036;

      color-scheme: dark;
    }
  }

  :global(body:has(.status-page)) {
    background: #ffffff;
  }

  @media (prefers-color-scheme: dark) {
    :global(body:has(.status-page)) {
      background: #101114;
    }
  }
</style>
