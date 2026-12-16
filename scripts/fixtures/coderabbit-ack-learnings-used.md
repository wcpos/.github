<!-- coderabbit-ai-generated:v1 -->

@kilbot Acknowledged.

<!-- coderabbit-skip-review-comment-follow-up -->

---

<details>
<summary>Learnings used</summary><blockquote>
<dl>
<dd>
<br>

```
Learnt from: kilbot
Repo: wcpos/monorepo PR: 2335
File: packages/order-math/src/internal/order-totals.ts:323-323
Timestamp: 2026-09-30T19:04:42.732Z
Learning: In packages/order-math/src/internal/order-totals.ts, preserve WooCommerce 10.1+ grand-total normalization semantics. WooCommerce set_total() and set_total_tax() call NumberUtil::round(), which calls NumberUtil::normalize() before rounding to price decimals. With the default WC_ROUNDING_PRECISION of 6, this intentionally turns 10 + 0.9049996 into 10.905 and then 10.91 at 2dp. Do not flag this 6dp normalization as loss of genuine fee precision or replace it with raw-value PHP rounding.
```

```
Learnt from: kilbot
Repo: wcpos/monorepo PR: 4196
File: packages/core/src/screens/main/orders/refund/calculate-refund.ts:105-105
Timestamp: 2026-12-16T20:33:24.625Z
Learning: Within repository "wcpos/monorepo", only for files matching one of ["packages/core/src/screens/main/orders/refund/calculate-refund.ts"]: In packages/core/src/screens/main/orders/refund/calculate-refund.ts, computeRefundAmount treats a custom amount that is zero in minor units as no change to the refund. It must not suppress an otherwise eligible cash-rounding adjustment when every remaining unit is selected. A non-zero custom amount represents the cashier's intended adjustment and suppresses the rounding share. Treating a typed zero as a custom adjustment can cause an under-refund or disable a rounded-down full refund.
```

</dd>
</dl>
</blockquote></details>



<!-- <review_comment_withdrawn> -->

Review thread resolved.

<sub><i>You are interacting with an AI system.</i></sub>

<!-- This is an auto-generated reply by CodeRabbit -->