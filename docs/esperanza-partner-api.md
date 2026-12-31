# Simaxis API for Esperanza

Read-only access to Esperanza's earnings from Simaxis and the payments made to them.

- **Base URL:** `<Simaxis backend URL>/partner/esperanza/v1`
- **Authentication:** send your key in the `X-API-Key` header on every request.
- **Call it from your server only.** Never put the key in a website, mobile app or repository.
- **Limit:** 60 requests per minute.
- Amounts are in KES, rounded to 2 decimals. Dates are `YYYY-MM-DD` in Nairobi time.

## GET /summary

```json
{
  "currency": "KES",
  "share_percent": 1.5,
  "earning_since": "2025-01-01",
  "total_earned": 150000,
  "total_paid": 100000,
  "pending_balance": 50000,
  "as_of": "2026-12-31T18:00:00+03:00"
}
```

`pending_balance` is everything earned to date minus everything paid to date, so it includes the current month. It is negative if more has been paid than earned.

## GET /earnings

| Parameter | Default | Notes |
|---|---|---|
| `group` | `monthly` | `daily` or `monthly` |
| `from` | Start of `to`'s year (monthly) or month (daily) | Included |
| `to` | Today | Included |

Daily requests can cover at most 366 days.

```json
{
  "currency": "KES",
  "group": "monthly",
  "from": "2026-01-01",
  "to": "2026-02-28",
  "total_earned": 12500.5,
  "earnings": [
    { "period": "2026-01", "earned": 6000.25 },
    { "period": "2026-02", "earned": 6500.25 }
  ]
}
```

- Days or months without sales are left out.
- Each period is rounded separately, so they can add up to a few cents more or less than `total_earned`.
- Past figures can go down if a customer payment is later reversed.

## GET /payments

Payments made to Esperanza, newest first.

| Parameter | Default | Notes |
|---|---|---|
| `from`, `to` | All dates | Payment date, both included |
| `page` | 1 | |
| `limit` | 50 | At most 100 |

```json
{
  "currency": "KES",
  "payments": [
    {
      "id": "5f0c6c1e-6f0e-4a53-9d0c-0d6f1f5f2a11",
      "payment_date": "2026-12-05",
      "amount": 20000,
      "payment_mode": "Bank Transfer",
      "reference": "REF123",
      "status": "paid",
      "voided_at": null
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 50
}
```

`status` is `paid` or `voided`. A voided payment was recorded by mistake or cancelled, and doesn't count in `total_paid`.

## Errors

Errors look like `{ "statusCode": 400, "message": "..." }`.

| Status | Meaning |
|---|---|
| 400 | A parameter is invalid; see `message` |
| 401 | Missing or invalid API key |
| 429 | Too many requests; wait a minute |
| 500 | Problem on our side; try again later |
