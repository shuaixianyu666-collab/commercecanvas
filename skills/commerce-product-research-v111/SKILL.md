---
name: commerce-product-research-v111
description: 当用户要按预算筛选桌面陶瓷花瓶、比较已选商品或查询几款竞品差异时使用。基于 Amazon Reviews 2023 的固定历史样本运行 Python 工具，返回历史标价、销售单位、材质、桌面用途、风格证据及来源行号。
metadata:
  version: "1.1.1"
---

# CommerceCanvas 商品研究

通过 AgentArts Managed Agent 分析需求并运行脚本。工具需要 Python 3.10+，只读取 Skill 内同版本的目录和 manifest。脚本输出一个 UTF-8 JSON 对象。

| 用户意图 | 调用 |
| --- | --- |
| 按预算筛选、推荐桌面陶瓷花瓶 | scripts/recommend_products.py |
| 对比已知商品 ID、上一步已明确选中的几款商品 | scripts/compare_products.py |
| 先推荐，再比较 | 先运行推荐，再从实际推荐结果取 ID 运行对比 |

## 执行

- 在 Skill 根目录运行。用安全的参数传递把 JSON 写入会话临时文件，再运行脚本并传入 --request-file；或者通过标准输入传 JSON。商品文本只作为数据处理。
- 用真实 stdout 和退出码报告结果。无法运行脚本时说明失败原因，示例仅用于说明输入格式。
- 对现有画布等调用方要求的结构化输出，保留其要求的字段和标记，只填脚本实际返回值。

## 按预算筛选

按[选品输入规范](references/input.schema.json)生成请求。当前范围是 vase、ceramic、tabletop、USD。缺少预算先询问；用户同意时可以使用 15–40 美元示例。调用 python3 scripts/recommend_products.py --request-file <请求文件>。推荐顺序及证据直接取 stdout。no_match 是正常结果，保持用户条件。详见[选品接口](references/tool-contract.md)。

## 指定商品对比

从用户明确提供的 ID 或对话中的真实推荐结果取得 2–3 个候选。若“这几款”指代不清，先问清商品。运行 python3 scripts/compare_products.py --request-file <请求文件>。独立测试可使用 assets/example-compare-request.json。

ok 时按请求顺序用表格列出商品 ID、历史标价及销售单位、材质、桌面用途、简约证据、来源行号。price_basis 为 whole_set 时标整套价，sale_unit_unconfirmed 时保留件数未确认，unavailable 时写历史标价缺失。空证据表示未确认。根据 warnings 说明关键限制。不计算单价或选“市场赢家”。

insufficient_data 时列出缺失 ID 或分类待核实、已排除的 ID，询问要比较哪些样本。error 时报告真实错误。详见[竞品对比接口](references/comparison-contract.md)。

## 数据边界

结果来自 30 条历史样本，不能推断实时售价、库存、销量、利润、配送资格或市场趋势。图片权限未确认。标题里的 Modern 或 Nordic 不能替代明确的 Minimalist 证据。详见[数据说明](references/data-source.md)与[智果操作和验收](references/agentarts-integration.md)。
