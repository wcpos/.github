**<sub><sub>![P2 Badge](https://img.shields.io/badge/P2-yellow?style=flat)</sub></sub>  Decode the selected store label only once**

For store names containing literal entity-like text, this additional decode corrupts the selected label because the Chip already calls `decode(value?.label || t('common.created_via_2'))` on line 99. For example, an API name of `Tools &amp;copy; Parts` previously displayed correctly as `Tools &copy; Parts`, but now displays as `Tools © Parts`, while the option list still shows the correct name. Remove one of the two decoding steps so the selected label and option list each decode the raw name exactly once.

Useful? React with 👍 / 👎.

<!-- codex-code-review-finding:v1 -->
