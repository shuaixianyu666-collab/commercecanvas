# 检索契约与实现说明

本包实现仓库 `docs/knowledge/retrieval-contract.md` 的草案 v0.1：

- 输入：`query`、`top_k`、`filters.scope`；
- 输出：`status`、`results[]`、`coverage`、`warnings`、`error`；
- 每条结果必须带 `source_id`、`locator`、`quote`、`source_date`、`license`；
- 无相关来源返回 `no_answer`，不生成结论；
- 参数错误返回 `INVALID_INPUT`，数据文件缺失返回 `DATASET_UNAVAILABLE`。

## 与平台知识库的关系

AgentArts 平台/第三方知识库不支持 Managed Agent（见 `docs/knowledge/sources.md` 的 K-012）。本包提供自建检索路线：

- 纯 Python、标准库，无第三方依赖；
- 语料在包内 `assets/knowledge.jsonl`，每条带来源和定位；
- 输出直接满足引用契约，不依赖平台的 `document_name/subtitle` 映射。

如果后续改为 C 在开发中心建知识检索工作流，`assets/knowledge.jsonl` 和 `docs/knowledge/retrieval-contract.md` 仍可复用，只需把工作流输出映射到同一契约。

## 当前语料

- K-003 样本快照（2 条）
- K-004 选品规则（6 条）
- K-005 竞品规则（4 条）
- K-006 数据边界（5 条）
- K-007 需求规格书 v1.1（2 条）
- K-008 AgentArts.03002202（2 条）
- K-012 知识库使用限制（1 条）
- K-013 知识检索节点（2 条）
- K-014 工作流知识库输出（1 条）
- K-016 引用契约（4 条）

K-009 品类知识、K-010 跨境合规、K-011 图片授权尚待收集；在此之前相关问题应返回 no_answer 或 partial。
