<script lang="ts">
  import { page } from '$app/state';

  const NAV_ITEMS = [
    { href: '/', icon: 'home', label: 'Beranda', isCenter: false },
    { href: '/riwayat', icon: 'history', label: 'Riwayat', isCenter: false },
    { href: '/tambah', icon: 'add', label: 'Tambah', isCenter: true },
    { href: '/analisis', icon: 'analytics', label: 'Analisis', isCenter: false },
    { href: '/profil', icon: 'person', label: 'Profil', isCenter: false },
  ];

  let currentPath = $derived(page.url.pathname);
</script>

<div
  class="fixed bottom-0 inset-x-0 z-50 pointer-events-none px-4 pt-8 pb-[max(1rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black/35 via-black/15 to-transparent"
>
  <nav
    aria-label="Navigasi utama"
    class="pointer-events-auto max-w-md mx-auto rounded-full bg-surface-container/88 backdrop-blur-2xl border border-outline-variant/20 shadow-[0_14px_34px_-6px_rgba(0,0,0,0.48)] px-2 py-1.5"
  >
    <div class="grid grid-cols-5 items-center">
      {#each NAV_ITEMS as { href, icon, label, isCenter } (href)}
        {@const isActive =
          href === '/'
            ? currentPath === '/'
            : currentPath === href || currentPath.startsWith(`${href}/`)}

        {#if isCenter}
          <a
            {href}
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
            class="relative flex flex-col items-center justify-center -mt-6 transition-transform duration-200 active:scale-95 group"
          >
            <span
              class="w-14 h-14 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-lg shadow-primary/40 ring-4 ring-surface/90 transition-all duration-200 group-hover:brightness-110 {isActive
                ? 'scale-105 ring-primary/30'
                : ''}"
            >
              <span
                class="material-symbols-outlined transition-transform duration-200 {isActive ? 'rotate-45' : ''}"
                style="font-size: 28px; font-variation-settings: 'FILL' 1, 'wght' 600;"
              >
                {icon}
              </span>
            </span>
            <span
              class="text-[10px] mt-1 tracking-wide leading-none transition-colors {isActive
                ? 'font-bold text-primary'
                : 'font-semibold text-on-surface-variant/75'}"
            >
              {label}
            </span>
          </a>
        {:else}
          <a
            {href}
            aria-current={isActive ? 'page' : undefined}
            class="relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-full transition-all duration-200 active:scale-95 {isActive
              ? 'bg-primary/14'
              : 'hover:bg-on-surface/5'}"
          >
            <span
              class="material-symbols-outlined transition-all duration-200 {isActive
                ? 'text-primary'
                : 'text-on-surface-variant/70'}"
              style="font-size: 22px; font-variation-settings: {isActive
                ? `'FILL' 1, 'wght' 500`
                : `'FILL' 0, 'wght' 350`};"
            >
              {icon}
            </span>
            <span
              class="text-[10px] tracking-wide leading-tight transition-all duration-200 {isActive
                ? 'font-bold text-primary'
                : 'font-medium text-on-surface-variant/70'}"
            >
              {label}
            </span>
          </a>
        {/if}
      {/each}
    </div>
  </nav>
</div>
