# CommerceCanvas 错误测试夹具

**这些文件故意包含无效商品数据，不能合入 `products.jsonl`。**

| 文件 | 故意制造的缺陷 | 校验器应拒绝的理由 |
|---|---|---|
| `negative_price.jsonl` | `price_minor` 为负数 | 价格必须为正整数美分或 null |
| `duplicate_ids.jsonl` | 两行使用同一个 `product_id` | 商品 ID 必须唯一 |
| `malformed.jsonl` | 不是合法 JSON | 无法解析的记录不得进入目录 |
| `wrong_types.jsonl` | 价格是字符串、币种为 EUR、attributes 是对象、sales_unit=set 但无 set_count | 字段类型与套装一致性均不合法 |
| `missing_required.jsonl` | 缺少 name_en、category_id、currency、attributes | 统一商品结构的必填字段缺失 |
| `incomplete_set.jsonl` | `sales_unit=set` 但未声明 `set_count` | 套装必须明确件数，否则不能折算单价 |

期望行为：加载器对每个文件返回结构化错误，不把坏记录部分写入主目录，也不使用默认值修复。
