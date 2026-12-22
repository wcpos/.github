<!-- coderabbit-ai-generated:v1 -->

@kilbot Thanks for the correction. A zero custom amount does not change the refund and should not suppress an otherwise eligible rounding adjustment. I withdraw the finding.

---

<details>
<summary>Learnings added</summary>
<dl>
<dd>
<br>

```
Learnt from: kilbot
Repo: wcpos/monorepo PR: 4196
File: packages/core/src/screens/main/orders/refund/calculate-refund.ts:105-105
Timestamp: 2026-12-16T20:33:23.528Z
Learning: Within repository "wcpos/monorepo", only for files matching one of ["packages/core/src/screens/main/orders/refund/calculate-refund.ts"]: In packages/core/src/screens/main/orders/refund/calculate-refund.ts, computeRefundAmount treats a custom amount that is zero in minor units as no change to the refund. It must not suppress an otherwise eligible cash-rounding adjustment when every remaining unit is selected. A non-zero custom amount represents the cashier's intended adjustment and suppresses the rounding share. Treating a typed zero as a custom adjustment can cause an under-refund or disable a rounded-down full refund.
```

> Note: Learnings are effective only in the context of similar code segments. To apply general coding guidelines, please configure [review instructions](https://docs.coderabbit.ai/guides/review-instructions). You can manage existing learnings in the [app](https://app.coderabbit.ai/learnings).

</dd>
</dl>
</details>



<!-- <review_comment_withdrawn> -->

Review thread resolved.

<sub><i>You are interacting with an AI system.</i></sub>

<!-- This is an auto-generated reply by CodeRabbit -->