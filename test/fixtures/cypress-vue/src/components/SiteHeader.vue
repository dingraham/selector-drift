<script setup lang="ts">
defineProps<{
  current: string;
  links: { name: string; label: string }[];
}>();
</script>

<template>
  <nav id="main-nav">
    <a
      v-for="link in links"
      :key="link.name"
      class="nav-item"
      :class="{ 'is-active': link.name === current }"
    >
      {{ link.label }}
    </a>
    <form role="search">
      <input name="query" type="search" placeholder="Search invoices" />
      <ul id="results"></ul>
    </form>
  </nav>
</template>
