"use strict";
/** @type {import('sequelize-cli').Migration} */
// One row per "Buy Tokens" request from the public website (M-Pesa STK push).
// status: rejected (meter not found / not synced) | failed (prompt could not
// be sent) | sent (prompt sent, waiting for customer) | paid | not_paid
// (customer cancelled, timed out or payment failed, per the STK callback).
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("website_stk_pushes", {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      meter_number: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      phone: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      amount: {
        type: Sequelize.FLOAT,
        allowNull: false,
      },
      status: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      reason: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      checkout_request_id: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      mpesa_receipt: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      result_desc: {
        type: Sequelize.STRING,
        allowNull: true,
      },
      created_at: {
        allowNull: false,
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
      updated_at: {
        allowNull: false,
        type: Sequelize.DATE,
        defaultValue: Sequelize.NOW,
      },
    });

    await queryInterface.addIndex("website_stk_pushes", ["meter_number"]);
    await queryInterface.addIndex("website_stk_pushes", ["created_at"]);
    await queryInterface.addIndex("website_stk_pushes", ["checkout_request_id"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("website_stk_pushes");
  },
};
