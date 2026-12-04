# AgentArts 接入与团队交接

当前状态：本地 Python 工具与 Skill 包准备完成；账号未开通信息沿用用户此前说明，未访问控制台、未上传、未部署服务器、未调用付费模型。

## 已核对的官方入口（2026-12-03）

- [Managed Agents 的 Skill](https://support.huaweicloud.com/managedagents-agentarts/agentarts_13_0011.html)：主控 Agent 关联 Skill，并通过实际对话检查调用；文档也列出了技能所需的委托/OBS 读取权限。
- [导入 Skill](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0367.html)：支持本地 ZIP，最大 10 MB；ZIP 中仅一个与 Skill 同名的顶层文件夹，内含 SKILL.md。
- [制品结构](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_01301.html)：SKILL.md 使用 YAML 元数据和 Markdown。该低代码介绍页另有旧版功能限制文字；Managed Agents 接入以其当前专用文档和实际控制台为准，不能保证所有模式都能直接执行。

## 后续云端步骤

1. 账号、比赛权益和计费情况明确后，确认目标 Managed Agent 可使用 Skill，并具备 Python 3.10+ 脚本运行能力。需要的读取委托由负责账号的成员检查，按实际资源范围配置。
2. 检查数据来源使用条件与云端处理范围后，在“我的资产 > Skill”导入本地 `commerce-product-research.zip`。
3. 在主控 Managed Agent 的“工具与 Skill”中关联技能，按产品研究意图路由。
4. 发送测试句：“从历史商品样本中筛选 15–40 美元、用于桌面装饰的陶瓷花瓶，最多 3 款，优先有明确简约描述的商品，允许套装。”
5. 在执行记录中确认实际运行脚本并读取 JSON；核对样本摘要、首选 MOVNO、3 条推荐及历史/套装提示。再验证无匹配、非法输入和排除套装三个分支。
6. 将云端调用记录、运行环境、延迟与错误写入验收记录，才算完成云端接入。只有导入截图不能证明调用成功。

若目标环境不能运行脚本，C 可把此逻辑包装为受保护的服务器工具并接入 Managed Agent；当前没有必要先搭建 FastAPI。本地接口没有监听端口，远程 HTTP 协议与鉴权应在确定云端连接方式后实现，不能把 Windows localhost 填成云端可达地址。

## 三人分工

- A：维护数据来源、清洗与筛选规则、输入输出规范、失败样例和解释依据。本包属于 A 的第一版选品交付，尚不代表竞品分析或知识库任务全部完成。
- B：从选品结果获取商品编号和证据；图片仍标未确认授权，生图部分独立接入。
- C：配置主控 Agent 和 Skill、对接前端/服务器、检查执行能力与访问控制、完成真实云端调用验收。

ZIP 是本地待验收制品，不代表已发布或已上传。代码与第三方数据的授权分别管理；不要把样本自动提交至公共 GitHub 仓库。
