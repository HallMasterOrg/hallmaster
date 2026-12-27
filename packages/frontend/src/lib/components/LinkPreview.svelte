<script lang="ts">
  import { page } from "$app/state";

  interface Props {
    title: string;
    description: string;
    image: string;
    color: string;
  }

  let { title, description, image, color }: Props = $props();

  const imageUrl = $derived(new URL(image, page.url.href).href);
</script>

<svelte:head>
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="HallMaster" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:image" content={imageUrl} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="theme-color" content={color} />
</svelte:head>
