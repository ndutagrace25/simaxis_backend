"use strict";
/** @type {import('sequelize-cli').Migration} */
// Payments made to Esperanza are voided instead of deleted, so their paid
// total never changes without a record of who changed it, when and why.
// Voided payments stay in the list but don't count towards the total paid.
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addColumn(
        "esperanza_payments",
        "is_voided",
        { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        { transaction }
      );
      await queryInterface.addColumn(
        "esperanza_payments",
        "voided_at",
        { type: Sequelize.DATE, allowNull: true },
        { transaction }
      );
      await queryInterface.addColumn(
        "esperanza_payments",
        "voided_by",
        {
          type: Sequelize.UUID,
          allowNull: true,
          references: { model: "users", key: "id" },
          onUpdate: "CASCADE",
          onDelete: "SET NULL",
        },
        { transaction }
      );
      await queryInterface.addColumn(
        "esperanza_payments",
        "void_reason",
        { type: Sequelize.TEXT, allowNull: true },
        { transaction }
      );
    });
  },
  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const column of ["void_reason", "voided_by", "voided_at", "is_voided"]) {
        await queryInterface.removeColumn("esperanza_payments", column, {
          transaction,
        });
      }
    });
  },
};
