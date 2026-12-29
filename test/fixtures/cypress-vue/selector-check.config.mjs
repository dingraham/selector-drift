export default {
  attributes: ["data-test"],
  transforms: {
    // Mirrors formatDataTest in cypress/support/selectors.ts
    formatDataTest: (value) =>
      value
        .trim()
        .replace(/[&(),?%^]/g, "")
        .replace(/[\s_./]/g, "-")
        .replace(/-{2,}/g, "-")
        .toLowerCase(),
  },
};
