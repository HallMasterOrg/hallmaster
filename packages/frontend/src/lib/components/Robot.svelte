<script lang="ts">
  import type { SVGAttributes } from "svelte/elements";

  interface Props extends SVGAttributes<SVGSVGElement> {
    animated?: boolean;
  }

  let { animated = false, ...props }: Props = $props();
</script>

<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  {...props}
>
  <g class={{ animated }}>
    <path class="antenna" d="M12 8V4H8" />
    <rect width="16" height="12" x="4" y="8" rx="2" />
    <path d="M2 14h2" />
    <path d="M20 14h2" />
    <g class="eyes stroke-primary-500">
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </g>
  </g>
</svg>

<style>
  @media (prefers-reduced-motion: no-preference) {
    .animated {
      animation: float 6s ease-in-out infinite;
    }

    .animated .antenna {
      transform-origin: 12px 8px;
      animation: wiggle 12s ease-in-out infinite;
    }

    .animated .eyes {
      transform-box: fill-box;
      transform-origin: center;
      animation:
        look 12s ease-in-out infinite,
        blink 4s ease-in-out infinite;
    }
  }

  @keyframes float {
    50% {
      translate: 0 -0.4px;
    }
  }

  @keyframes wiggle {
    0%,
    62%,
    78%,
    100% {
      rotate: 0deg;
    }
    65%,
    73% {
      rotate: -5deg;
    }
    69% {
      rotate: 5deg;
    }
  }

  @keyframes look {
    0%,
    15%,
    60%,
    100% {
      translate: 0 0;
    }
    20%,
    40% {
      translate: -1.5px 0.3px;
    }
    45%,
    55% {
      translate: 1px -0.3px;
    }
  }

  @keyframes blink {
    0%,
    92%,
    100% {
      scale: 1 1;
    }
    96% {
      scale: 1 0.1;
    }
  }
</style>
