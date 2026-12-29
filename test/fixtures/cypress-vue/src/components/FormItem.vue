<script setup lang="ts">
defineProps<{ dataTest: string; type: string }>();
</script>

<template>
  <label :data-test="`${dataTest}-${type}`"><slot /></label>
</template>
