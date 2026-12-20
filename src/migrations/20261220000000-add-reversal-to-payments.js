"use strict";
/** @type {import('sequelize-cli').Migration} */
// A payment can be marked as reversed (e.g. the M-Pesa transaction was
// reversed by Safaricom). Reversed payments stay in the payments list but are
// left out of revenue reports. We keep who reversed it, when and why.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("payments", "is_reversed", {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
    await queryInterface.addColumn("payments", "reversed_at", {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn("payments", "reversed_by", {
      type: Sequelize.UUID,
      allowNull: true,
      references: { model: "users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    });
    await queryInterface.addColumn("payments", "reversal_reason", {
      type: Sequelize.TEXT,
      allowNull: true,
    });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("payments", "reversal_reason");
    await queryInterface.removeColumn("payments", "reversed_by");
    await queryInterface.removeColumn("payments", "reversed_at");
    await queryInterface.removeColumn("payments", "is_reversed");
  },
};
