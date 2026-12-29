<script setup lang="ts">
import BaseCard from "../components/BaseCard.vue";
import { TABS, WIDGETS } from "../constants/tabs";

defineProps<{ rows: { id: number }[]; isActive: boolean }>();
</script>

<template>
  <nav>
    <a v-for="tab in TABS" :key="tab.id" :data-test="tab.dataTest">{{
      tab.id
    }}</a>
  </nav>
  <span :data-test="isActive ? 'status-active' : 'status-inactive'" />
  <BaseCard data-test="revenue" title="Revenue" />
  <BaseCard
    v-for="widget in WIDGETS"
    :key="widget.id"
    :data-test="widget.id"
    :title="widget.id"
  />
  <ul>
    <li v-for="row in rows" :key="row.id" :data-test="`row-${row.id}`">
      {{ row.id }}
    </li>
  </ul>
</template>
