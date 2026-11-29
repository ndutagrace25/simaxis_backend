"use strict";
/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("sms_logs", {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false,
      },
      // Where the SMS came from: stk_callback, c2b_confirmation, manual_payment, manual_resend
      source: { type: Sequelize.STRING, allowNull: false },
      meter_id: { type: Sequelize.UUID, allowNull: true },
      meter_number: { type: Sequelize.STRING, allowNull: true },
      payment_code: { type: Sequelize.STRING, allowNull: true },
      token: { type: Sequelize.STRING, allowNull: true },
      // What we were given: a plain number, or Safaricom's SHA-256 hash for Paybill payments
      original_mobile: { type: Sequelize.STRING, allowNull: false },
      is_hashed: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      // The real number, when a hash was matched against phones we already know
      resolved_phone: { type: Sequelize.STRING, allowNull: true },
      // Advanta route: "sms" (SMS_URL) or "otp" (SMS_URL_OTP)
      route: { type: Sequelize.STRING, allowNull: false },
      message: { type: Sequelize.TEXT, allowNull: false },
      // pending -> sending -> sent | failed (failed rows are retried until attempts run out)
      status: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: "pending",
      },
      attempts: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      response_code: { type: Sequelize.STRING, allowNull: true },
      response_description: { type: Sequelize.TEXT, allowNull: true },
      message_id: { type: Sequelize.STRING, allowNull: true },
      last_error: { type: Sequelize.TEXT, allowNull: true },
      last_attempt_at: { type: Sequelize.DATE, allowNull: true },
      next_retry_at: { type: Sequelize.DATE, allowNull: true },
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

    await queryInterface.addIndex("sms_logs", ["status", "next_retry_at"]);
    await queryInterface.addIndex("sms_logs", ["meter_number"]);
    await queryInterface.addIndex("sms_logs", ["payment_code"]);
  },
  async down(queryInterface) {
    await queryInterface.dropTable("sms_logs");
  },
};
