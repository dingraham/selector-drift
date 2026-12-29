<script setup lang="ts">
defineProps<{ dataTest?: string }>();
</script>

<template>
  <button :data-test="dataTest"><slot /></button>
</template>
