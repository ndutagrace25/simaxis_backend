"use strict";
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // Advanta delivery report: what happened after Advanta accepted the SMS
    // (e.g. DeliveredToTerminal, SenderName Blacklisted, AbsentSubscriber).
    await queryInterface.addColumn("sms_logs", "delivery_status", {
      type: Sequelize.STRING,
      allowNull: true,
    });
    await queryInterface.addColumn("sms_logs", "delivery_code", {
      type: Sequelize.STRING,
      allowNull: true,
    });
    await queryInterface.addColumn("sms_logs", "delivered_at", {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn("sms_logs", "delivery_tat", {
      type: Sequelize.STRING,
      allowNull: true,
    });
    // Bookkeeping for polling Advanta's getdlr endpoint
    await queryInterface.addColumn("sms_logs", "dlr_checked_at", {
      type: Sequelize.DATE,
      allowNull: true,
    });
    await queryInterface.addColumn("sms_logs", "dlr_checks", {
      type: Sequelize.INTEGER,
      allowNull: false,
      defaultValue: 0,
    });

    await queryInterface.addIndex("sms_logs", ["message_id"]);
    await queryInterface.addIndex("sms_logs", ["status", "delivery_status"]);
  },
  async down(queryInterface) {
    await queryInterface.removeIndex("sms_logs", ["status", "delivery_status"]);
    await queryInterface.removeIndex("sms_logs", ["message_id"]);
    for (const column of [
      "dlr_checks",
      "dlr_checked_at",
      "delivery_tat",
      "delivered_at",
      "delivery_code",
      "delivery_status",
    ]) {
      await queryInterface.removeColumn("sms_logs", column);
    }
  },
};
