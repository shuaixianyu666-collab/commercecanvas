# AgentArts 更新与验收

选品版此前已在项目的 Managed Agent 中验证。此包的竞品对比在本地验收，导入后仍须验证一次真正的云端脚本调用。

## 导入与挂载

1. 在原智能体所在区域进入“我的资产 > Skill”。主包的资产名为 commerce-product-research。导入压缩包后打开详情，检查 SKILL.md 里的版本为 1.1.1，并确认 scripts/compare_products.py 可见。
2. 如果同名资产无法导入，使用名称已改为 commerce-product-research-v111 的并行包。旧资产保留。项目的画布选品会点名原 Skill，并行测试时保留原 Skill 在现有 Agent 上。
3. 进入 “Managed Agents > 现有智能体 > 编辑 > 工具与 Skill”，关联更新后的资产，核对引用。保存为新版本。若界面提供 Skill 资源版本选择，选择刚导入的版本。控制台的数字资源版本和包内 1.1.1 是两套编号。
4. 打开该智能体的 Playground 并开始新会话。若界面提供 Agent 版本选择，选刚保存的版本。用实际脚本 stdout 和工具执行记录验收。

## 可复制的测试

正常对比：

> 用已挂载的最新版商品研究 Skill 实际执行 scripts/compare_products.py，比对 B09Z2CNHCS 和 B0982NMFNY。请给出 stdout 的 tool、skill_version、status，以及商品的历史标价、销售单位和来源行号。

预期 tool 为 compare_products、skill_version 为 1.1.1、status 为 ok。两款分别为 32.99 USD 整套（2 件，第 6395 行）和 17.99 USD（件数未确认，第 2797 行）。

缺失样本：

> 用同一个 Skill 实际比较 B09Z2CNHCS 和 AAAAAAAAAA。请按脚本报告 status 和缺失 ID。

预期 insufficient_data，缺失 ID 为 AAAAAAAAAA。

原选品回归：

> 用 commerce-product-research 从历史样本筛选 15–40 美元的桌面陶瓷花瓶，最多三款，允许套装，优先明确简约风格。请实际执行选品脚本，报告样本数、符合数和返回数。

预期 30 / 9 / 3。若使用同名更新，核对原画布入口也仍能完成选品。

## 排查

找不到 compare_products.py 时，先检查 Agent 引用、保存后的版本和新会话。出现 DATASET_UNAVAILABLE 时，检查 ZIP 内同时有 assets/products.json 和 assets/manifest.json。只有工具记录提示运行权限被拒绝时，才检查已有 Bash 执行配置和委托。

[华为云导入 Skill](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0367.html) · [Managed Agents Playground](https://support.huaweicloud.com/qs-agentarts/agentarts_04_0003.html)
