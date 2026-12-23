"use strict";

// Safaricom sometimes delivers the same STK callback twice within
// milliseconds. Both copies passed the "does this M-Pesa code exist?" check
// before either was saved, so the payment was recorded twice and Stron
// issued two tokens. A unique index makes the second insert fail before any
// token is generated.
//
// Earlier duplicates are kept for the record but marked reversed (the
// earliest copy stays as the real payment), so they stop counting as revenue
// and don't block the index.

const INDEX_NAME = "payments_payment_code_unique_active";

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `UPDATE payments p
            SET is_reversed = true,
                reversed_at = now(),
                reversed_by = NULL,
                reversal_reason = 'Duplicate M-Pesa callback: same M-Pesa code recorded twice. The first record is kept as the payment.',
                updated_at = now()
           FROM (
             SELECT id,
                    row_number() OVER (
                      PARTITION BY payment_code ORDER BY created_at, id
                    ) AS rn
               FROM payments
              WHERE amount > 0 AND is_reversed = false AND payment_code IS NOT NULL
           ) d
          WHERE p.id = d.id AND d.rn > 1`,
        { transaction }
      );

      await queryInterface.sequelize.query(
        `CREATE UNIQUE INDEX ${INDEX_NAME}
            ON payments (payment_code)
         WHERE amount > 0 AND is_reversed = false`,
        { transaction }
      );
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`DROP INDEX IF EXISTS ${INDEX_NAME}`);
  },
};
