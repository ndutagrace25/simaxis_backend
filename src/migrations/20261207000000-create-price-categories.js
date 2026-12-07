"use strict";
/** @type {import('sequelize-cli').Migration} */
// Price categories, kept in sync with Stron's price list (NewPrice /
// UpdatePrice / DeletePrice, keyed by PRICE_ID). The categories that already
// existed on Stron are added by the seeder 20261207000000-price-categories.js.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("price_categories", {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      price_id: { type: Sequelize.STRING, allowNull: true, unique: true },
      name: { type: Sequelize.STRING, allowNull: false, unique: true },
      price: { type: Sequelize.FLOAT, allowNull: false },
      vat_rate: { type: Sequelize.FLOAT, allowNull: false, defaultValue: 0 },
      price_unit: { type: Sequelize.STRING, allowNull: false, defaultValue: "KES" },
      remark: { type: Sequelize.STRING, allowNull: true },
      is_synced_to_stron: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.NOW },
      updated_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.NOW },
    });
  },
  async down(queryInterface) {
    await queryInterface.dropTable("price_categories");
  },
};
