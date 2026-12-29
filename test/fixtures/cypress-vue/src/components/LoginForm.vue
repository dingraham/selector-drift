<script setup lang="ts">
import BaseButton from "./BaseButton.vue";
</script>

<template>
  <form data-test="login-form">
    <input data-test="login-email" type="email" />
    <input data-test="login-password" type="password" />
    <BaseButton data-test="login-submit-button">Sign in</BaseButton>
  </form>
</template>
