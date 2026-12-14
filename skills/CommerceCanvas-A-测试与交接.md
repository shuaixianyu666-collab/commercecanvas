# CommerceCanvas A 模块测试与交接

版本为 2026-12-10。新商品 Skill 版本为 1.0.0，模拟目录版本为 2026.12.0。

## 交付范围

| 文件或 Skill | 用途 |
| --- | --- |
| `commerce-catalog-research.zip` | 导入智果。用 600 条模拟商品覆盖 20 个叶子品类，完成中英文搜索、预算与库存选品、2–3 款商品对比及目录自检 |
| `commerce-knowledge-retrieval.zip` | 项目知识检索，含 29 个知识片段。已有同名 Skill 的账号可继续用现有版本 |
| `commerce-product-research-v111.zip` | 原 Amazon Reviews 2023 历史花瓶路径。有历史展示需求时挂载，商品标识和价格语义与模拟目录分开 |
| `CommerceCanvas-A-source-and-tests.zip` | 交给队友。包括仓库相对路径结构、运行源码、数据、验收集、错误夹具、测试报告、交接说明 |
| `catalog-acceptance.json` | 60 条本地机器验收的实际状态和断言结果 |

模拟目录适用范围是所收录的 20 个品类，验证搜索、筛选和对比逻辑跨类复用。目录商品、价格和库存均为模拟，参赛演示时保留“模拟商品 · 演示价格与库存”及目录版本。比赛对模拟数据的接受条件由正式赛题材料确定。

## 1. 在智果做一次联调

1. 打开西南-贵阳一的智果控制台 → **我的资产 → Skill → 导入**，上传 `commerce-catalog-research.zip`。核对导入后的资产名为 `commerce-catalog-research`。已有 `commerce-knowledge-retrieval` 时直接选用。 [华为云导入 Skill 指南](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0367.html)
2. 在 **Managed Agents** 里编辑此前的 `commercecanvas-a-test`，或创建测试 Agent。描述可写“商绘智界 A 模块测试，执行模拟目录的跨品类搜索、选品、对比与项目知识引用”。在“工具与 Skill”启用 `bash`、`read_file`、`write_file`，选择 `commerce-catalog-research` 和 `commerce-knowledge-retrieval`。历史样本需要时再加入 `commerce-product-research-v111`。 [华为云 Managed Agents 设置](https://support.huaweicloud.com/managedagents-agentarts/agentarts_13_0004.html)
3. 粘贴下方提示词，保存为新版本，从该智能体详情进入 **Playground** 开新会话。用第 2 节的提示逐条验证。只需先跑这几组，每轮查看实际工具调用、stdout 和退出码，记录 Agent 版本与会话或请求 ID。云端日志中保留可用于复现的工具轨迹。

### 测试 Agent 提示词

```text
你是商绘智界 CommerceCanvas 的 A 模块测试智能体。

模拟目录内搜索、按预算或库存选品、查看目录覆盖以及按 SIM 商品 ID 对比，使用 commerce-catalog-research。先加载 Skill，再根据 SKILL.md 实际调用 Python 工具。选品后对比时，按实际返回顺序传商品 ID；默认展示最多 5 款。显式标注“模拟商品 · 演示价格与库存”、catalog_version。依据工具结果说明价格、币种、销售单位和缺失字段，提供需要的 source_ref。保留用户约束和错误输入，空结果、参数错误和执行故障分别说明。

项目知识和规则引用使用 commerce-knowledge-retrieval，从实际返回的片段引用来源编号和位置。模拟目录的当前覆盖由 commerce-catalog-research 的 list_categories 或 self_check 证明。只在用户明确请求 Amazon Reviews 2023 历史花瓶样本且已挂载 commerce-product-research-v111 时使用历史 Skill，注明历史来源。当前没有接入真实商品 API。按照实际搜索、选品和对比工具的返回作答。
```

## 2. Playground 验收

| 发送给 Agent 的话 | 验收要点 |
| --- | --- |
| 实际调用模拟目录 Skill 的自检，给出状态、版本、商品数、品类数。 | `catalog_research` / `ok`，2026.12.0，600 条，20 类，明确模拟 |
| 在模拟目录用英文别名 commuter backpack 搜通勤背包，再筛出 24.99–79.99 美元、只看有货的台灯。两次分别报告结果。 | 实际调用两次，背包和台灯各走自己的品类，台灯保留两个精确边界和库存条件 |
| 依据模拟目录比较 SIM-MUG-011 和 SIM-MUG-016 的容量、材质和标价，按给定顺序。 | 两款容量分别为 400 和 280 ml，标价 20.00 和 7.99 USD，带销售单位与来源 |
| 陶瓷花瓶预算下限 40、上限 15 美元，原样传参测试。再试花瓶预算 1000–1100 美元。 | 前一次 `invalid_budget`、退出码 2；后一次 `no_match`、退出码 0 |
| 只用项目知识检索 Skill，预算上下限包含吗？附片段和出处。 |实际运行知识脚本并引用 K-004；对商品当前覆盖另用商品目录自检 |

最省调用量的顺序是先自检，再跑跨品类、对比和一次引用。最终演示可以保留一段跨类操作的录屏及表中错误区分的截图。若 Skill 已在列表中但没有执行，先核对保存的 Agent 版本、会话和实际工具轨迹。遇到 `AgentArts.03002202` 可参照对应错误说明。 [华为云关于 AgentArts.03002202 的处理步骤](https://support.huaweicloud.com/managedagents-agentarts/agentarts_13_0033.html)

## 3. 本地复现

解压源码交接包后，从解压根目录运行。Python 3.10+，无需安装第三方库。

```powershell
python -B .\skills\commerce-catalog-research\scripts\catalog_research.py --self-check
python -B .\skills\commerce-catalog-research\scripts\run_acceptance.py
python -B .\skills\commerce-catalog-research\scripts\run_acceptance.py --split holdout
python -B -m unittest discover -s .\skills\commerce-knowledge-retrieval\scripts
python -B -m unittest discover -s .\skills\commerce-product-research\scripts
```

开发用例 56/56，保留类目用例 4/4，6 份错误夹具均拒绝。知识检索 28/28、历史花瓶 Skill 19/19。60 条目录用例使用交付数据包里的预期结果比较结构化返回，覆盖 20 个类目的选品、双语搜索、对比、缺失数据、坏输入和预算边界。评估集及错误夹具保存在源码交接包。待补记录为本次新目录的云端工具轨迹与网页联调结果。

## 4. 交给队友与 A 模块验收

- **A** 负责确认智果实际加载新 Skill，并保存以上验证证据。提供源码、导入包、目录版本与测试报告。源数据由团队提供的 `CommerceCanvas_delivery_2026.12.0.zip` 导入，原商品 JSONL 字节保持一致，运行用分类 JSON 去掉验收探针。原 ZIP 请随项目数据归档保留。 
- **C** 接收源码交接包和导入包。当前页仍需把通用模式的 Skill 路由接到 `commerce-catalog-research`。前端和服务端保持消费实际工具结果，卡片跟随 `data_mode`、`display_label`、`provenance.catalog_version`，保留 `SIM-` ID 和 `source_ref`。把选品与对比请求分别传给同一 Managed Agent。保留历史花瓶展示入口的来源说明。API Key 存放服务端环境变量中。
- **B** 的生图 Skill 可在整合验证时读取已选商品标题、属性和简述。队友需在画布延续商品模拟标记，按实际授权来源使用素材。
- **GitHub** 将源码交接包里的相关文件按 `skills/`、`docs/` 路径对比合并到项目分支。已有旧技能内容先比较文件差异。提交范围以 A 模块为主，三份智果导入 ZIP 可通过团队协作渠道随源码交付。 [CommerceCanvas 团队仓库](https://github.com/shuaixianyu666-collab/commercecanvas)
- **验收口径** A 的本地交付已经通过。新目录在智果跑通自检、跨品类、对比和知识引用后，A 可以签字交接；网页接通由 C 完成。赛题提交表述可写“经 20 个叶子品类、600 条模拟商品及 60 条本地验收测试，验证了跨品类筛选与竞品对比链路”，并附智果实测证据。
