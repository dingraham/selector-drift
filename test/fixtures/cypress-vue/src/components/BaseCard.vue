<script setup lang="ts">
// Shared component: appends its own suffix to the data-test it receives
defineProps<{ dataTest: string; title: string }>();
</script>

<template>
  <section :data-test="`${dataTest}-card`">
    <h2>{{ title }}</h2>
    <button :data-test="`${dataTest}-card-close`">×</button>
    <slot />
  </section>
</template>
