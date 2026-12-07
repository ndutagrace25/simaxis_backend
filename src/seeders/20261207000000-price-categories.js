"use strict";

// The price categories that already existed on Stron before they were
// managed from the dashboard. Stron has no API to list prices, so their Stron
// PRICE_IDs are unknown: they're added with price_id NULL ("Not linked") and
// can be linked from the Price Categories tab. Safe to run more than once:
// categories that already exist (by name) are skipped.

const EXISTING = [
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0001", name: "Domestic", price: 32.98 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0002", name: "TIER ONE", price: 68.5 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0003", name: "TIER TWO", price: 55.25 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0004", name: "TIER THREE", price: 50.75 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0005", name: "CAT-29.37", price: 29.37 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0006", name: "TIER FIVE", price: 40.25 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0007", name: "TIER SIX", price: 35.75 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0008", name: "TIER SEVEN", price: 32.65 },
  { id: "7c1f0a52-1b0e-4c51-9a1e-2f6d0b9c0009", name: "TIER EIGHT", price: 25.0 },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const [rows] = await queryInterface.sequelize.query(
      "SELECT name FROM price_categories"
    );
    const existing = new Set(rows.map((r) => r.name));
    const now = new Date();

    const toInsert = EXISTING.filter((c) => !existing.has(c.name)).map((c) => ({
      ...c,
      price_id: null,
      vat_rate: 0,
      price_unit: "KES",
      remark: "Existing on Stron before price categories were managed here",
      is_synced_to_stron: true,
      created_at: now,
      updated_at: now,
    }));

    if (toInsert.length) {
      await queryInterface.bulkInsert("price_categories", toInsert, {});
    }
  },

  async down(queryInterface, Sequelize) {
    // Only removes the seeded rows, and only while they're still unlinked.
    await queryInterface.bulkDelete(
      "price_categories",
      {
        id: EXISTING.map((c) => c.id),
        price_id: null,
      },
      {}
    );
  },
};
