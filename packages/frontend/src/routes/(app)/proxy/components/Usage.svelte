<script lang="ts">
  import { CopyIcon } from "@lucide/svelte";

  import { getProxy } from "#lib/remotes/proxy.remote.ts";
  import toaster from "#lib/utils/toaster.ts";

  let { apiUrl, variable } = $derived(await getProxy());

  let libraries = $derived([
    {
      name: "discord.js",
      code: `new Client({\n  intents,\n  rest: { api: process.env.${variable} ?? "https://discord.com/api" },\n});`,
    },
    {
      name: "discord.py",
      code: `import os\n\nfrom discord import http\n\nhttp.Route.BASE = os.environ.get("${variable}", "https://discord.com/api") + "/v10"`,
    },
    {
      name: "JDA",
      code: `String api = Objects.requireNonNullElse(System.getenv("${variable}"), "https://discord.com/api");\nRestConfig config = new RestConfig().setBaseUrl(api + "/v10/");\n\nJDABuilder.createDefault(token).setRestConfig(config);`,
    },
  ]);
  let selected = $state(0);

  function copy(value: string) {
    navigator.clipboard.writeText(value).then(
      () => toaster.create({ type: "success", title: "Copied" }),
      () => toaster.create({ type: "error", title: "Could not copy, select the text instead" }),
    );
  }
</script>

<p class="text-sm">
  Every cluster gets
  <code class="code">{variable}={apiUrl}</code>
  when the proxy is on. Keep Discord as the fallback: the clusters deployed while the proxy is off don't
  get the variable, and bots that leave it unused keep calling Discord directly.
</p>

<div class="overflow-hidden rounded-container border border-surface-200-800">
  <div class="flex items-center gap-1 border-b border-surface-200-800 p-1">
    {#each libraries as library, index (library.name)}
      <button
        type="button"
        aria-pressed={selected === index}
        class={[
          "btn btn-sm",
          selected === index ? "preset-filled-surface-100-900" : "hover:preset-tonal",
        ]}
        onclick={() => (selected = index)}
      >
        {library.name}
      </button>
    {/each}

    <button
      type="button"
      class="ml-auto btn-icon btn-icon-sm hover:preset-tonal"
      aria-label="Copy the snippet"
      onclick={() => copy(libraries[selected].code)}
    >
      <CopyIcon class="size-elem-sm" />
    </button>
  </div>

  <pre class="overflow-x-auto p-3 font-mono text-xs">{libraries[selected].code}</pre>
</div>
