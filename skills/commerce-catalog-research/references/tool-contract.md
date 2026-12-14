# CommerceCanvas 模拟目录工具契约

`skill_version` 为 1.0.0，`schema_version` 为 1.0。商品目录 2026.12.0 含 600 条虚构商品、20 个叶子品类。Python 3.10+，标准库运行。每次读取都检查商品和分类文件的 SHA-256 与结构。最终商品 ID 为 `SIM-…`，商品来源 `synthetic-catalog://commercecanvas/2026.12.0/<product_id>` 是项目内部定位符，可用 ID 回查 `assets/products.jsonl`。

## 请求

UTF-8 JSON，单个对象，上限 16 KiB。CLI 从 stdin 或 `--request-file` 读取。 `--self-check` 直接验证打包数据。

| 意图或字段 | 规则 |
| --- | --- |
| `list_categories` / `self_check` | 目录分类、别名及计数 / 快照、版本及计数 |
| `search` / `select` | `query` 或 `category_id` 至少填一项 |
| `query` | 1–160 字符，支持已登记的中英文别名和文本短语，去除首尾空格，统一 Unicode 形式和大小写 |
| `category_id` | 取自 `list_categories` |
| `budget` | `{"min_minor":1500,"max_minor":4000,"currency":"USD"}`，金额是整数美分；边界可省略一侧 |
| `availability_filter` | 可选，取 `in_stock`、`out_of_stock`、`unknown` 的非空子集 |
| `options` | 可选，`limit` 1–50，默认 30；`offset` 从 0 开始；排序为 `relevance`、`unspecified`、`price_asc`、`price_desc`。同分按 ID；价格缺失排最后 |
| `required_attributes` | 搜索与选品要求字段存在；对比要求各商品有同类型、同单位的字段值 |
| `compare` | `product_ids` 为 2–3 个不同 SIM ID，`requested_fields` 可指定例如 `material` 或 `price_minor`。省略字段时取通用标价、销售单位及有限数量的共同属性 |

示例请求分别适用以下操作，先将一行保存为 UTF-8 JSON，再传给 CLI。

```json
{"intent":"select","category_id":"home-vase","budget":{"min_minor":1800,"max_minor":3600,"currency":"USD"},"availability_filter":["in_stock"],"options":{"limit":5,"sort":"price_asc"}}
```

```json
{"intent":"compare","product_ids":["SIM-MUG-011","SIM-MUG-016"],"requested_fields":["capacity_ml","material","price_minor"]}
```

## 返回和展示

- 每条返回含 `tool`、`skill_version`、`status`、`data_mode`、`display_label`、`data`、`error`、`provenance`。成功载入目录时提供版本、覆盖数量、源文件哈希。
- `search` 和 `select` 提供 `products`、当前页数量、总匹配数和分页参数。设置价格边界时，缺价商品直接排除，价格筛选单位为目录标价。
- `compare` 提供输入顺序、可比字段、缺失字段、逐项值及单位、每件价可比性。只有单件明确或套装件数明确且整除时才提供整数每件价。遇到价格、件数、字段缺失或单位不兼容时按返回状态呈现。
- 当筛选条件无匹配时返回 `no_match`；筛选显式品类不在目录中时返回 `unsupported_category`；已找到商品但指定的可比必填字段不足时返回 `insufficient_product_data`。
- 退出码 0 表示正常处理，包括 `ok`、`partial`、`no_match`、`insufficient_product_data`。退出码 2 表示请求无法处理，结合 `error.code` 识别错误。退出码 3 表示 `dataset_unavailable`。
- 给所有结果显示“模拟商品 · 演示价格与库存”。USD 美分按两位小数显示，`null` 显示“缺失或未确认”。保留套装价或销售单位标签和当前数据版本。
- 脚本运行时只读包内商品资产，目录不访问市场接口、图片服务或交易服务。更换数据源需要更新数据适配或目录资产，之后重新验收。源商品 JSONL 及独立验收集来自团队交付的模拟数据包。
