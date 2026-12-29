<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ name: string }>();
// Built in script, bound in the template: only visible to the check as a loose pattern
const itemTest = computed(() => `menu-item-${props.name}`);
</script>

<template>
  <li :data-test="itemTest"><slot /></li>
</template>
