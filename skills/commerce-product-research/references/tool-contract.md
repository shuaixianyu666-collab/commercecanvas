# 商品筛选工具接口 v1.0

工具名称：`recommend_products`。当前是本地 Python/JSON 接口，不是已发布 HTTP API，也不是 MCP 服务。AgentArts 通过 Skill 执行脚本；如目标运行环境不能执行 Python，由 C 在服务器包装同一逻辑，主控仍保留在 AgentArts。

## 输入

一个 UTF-8 JSON 对象，最多 16 KiB。必填 `category`、`material_family`、`usage`、`currency`、`min_price`、`max_price`。默认 `limit=3`、`prefer_minimalist=true`、`allow_sets=true`。未知字段、重复 JSON 键、非有限数字、字符串价格均报错；上下限包含边界，最大价格不得小于最小价格。

输入 JSON 不接受数据路径、命令、脚本、URL 或提示词。CLI 的 `--request-file` 只由调用方选择请求文件；商品数据始终读取包内 assets/products.json 并校验摘要。将未支持的品类返回 `UNSUPPORTED_REQUEST`，扩展品类需补充资料、清洗和证据规则后升级接口，不只是改 category 字符串。

## 输出

stdout 恰好一个 JSON 对象：`schema_version`、`tool`、`status`、`request`、`data`、`provenance`、`error`。不在 stdout 混入进度日志。

| status | 退出码 | 含义 |
|---|---:|---|
| ok | 0 | 得到 1–3 条结果；保留全部样本的筛选审计 |
| no_match | 0 | 合法输入，无匹配；recommendations=[] |
| error / INVALID_INPUT | 2 | 请求格式、类型、范围或字段错误 |
| error / UNSUPPORTED_REQUEST | 2 | 当前类别、用途、材质家族或币种不支持 |
| error / DATASET_UNAVAILABLE | 3 | 本地数据缺失、损坏或结构不兼容 |

成功时 `request` 为包含默认值的实际条件，`data` 为筛选结果、推荐证据和逐条审计，`provenance` 为历史来源与样本摘要，`error=null`。错误时 request/data/provenance 为 null，error.code/message 为错误说明。`--help` 为人工帮助命令，不属于 JSON 调用协议。

## 解释规则

硬条件：保留候选、有效 USD 历史价格、区间内、有陶瓷与桌面证据、无阻断性矛盾。未知值不能当作已满足硬条件。按明确 Minimalist 证据优先，其次标价升序、最后商品编号确定顺序。关闭 prefer_minimalist 时仅按后两项排序。

默认允许单件/套装/销售件数未知的商品，但逐条提示。`allow_sets=false` 严格只接受 sale_unit=single，不依据模糊的 Number of Pieces 猜测单件。首批清洗数据没有已确认 single，因此该模式可以返回无结果。

价格始终是所售商品或套装的历史总标价，不将不同套装作单价比较。当前风格/用途只检查标题与指定属性，空证据意味着未确认，不表示商品一定不具备该特征。

## C 对接约定

通过标准输入/请求文件传 JSON，不拼接 shell 字符串。调用时设置进程超时（本地样本可先设 10 秒，云端资源另行实测）；超时由调用方报告 TOOL_TIMEOUT，不能伪装成 no_match。原样传递结构化错误；前端展示历史数据标记和套装单位。调用方不提供时不自动购买模型、资源或申请密钥。
