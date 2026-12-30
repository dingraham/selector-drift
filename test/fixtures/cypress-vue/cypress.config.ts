import { defineConfig } from "cypress";

export default defineConfig({
  e2e: {
    // Specs visit paths ("/login"), not full addresses
    baseUrl: "http://localhost:5173",
  },
});
