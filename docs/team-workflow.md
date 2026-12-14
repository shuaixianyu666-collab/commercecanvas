# 团队协作

- A：选品、数据来源、评分与竞品 Skill。
- B：视觉创作 Skill、生图工具、图片存储与评价。
- C：画布、AgentArts 主控 Agent、服务端适配与部署。

在各自分支开发，通过 Pull Request 审查合并。建议分支前缀为 feature/research-、feature/visual-、feature/canvas-。不要在同一个本地目录同时切换三人的分支；各自克隆仓库。

不得提交真实密钥、.env.local、依赖、日志、模型输出大文件或未经授权的数据。只有 .env.example 可以入库。云端 Agent 配置应记录脱敏版本；真实凭据在平台或部署环境管理。

当前代码基于 kyh/ai-canvas，保留其历史与说明。原 package.json 声明 MIT，独立许可证文件仍待核实，不要自行替原作者签发许可证。

开发基线为 Node.js 24.x、pnpm 12.3.4。安装使用锁文件：

```powershell
pnpm dlx pnpm@12.3.4 install --frozen-lockfile
Copy-Item .env.example .env.local
pnpm dlx pnpm@12.3.4 dev --hostname 127.0.0.1
```

Copy-Item 仅适用于尚无 .env.local 的新克隆。现有本地配置不要覆盖。

检查：typecheck、lint、format、test。Windows 原 test 命令可能发现 0 测试，需显式枚举 *.test.ts。全仓 CRLF 格式问题仍待统一处理。不要在 dev 运行期间执行 eve build。

需求基线见 requirements-v1.0.md。当前已接通 AgentArts 历史样本选品、商品卡片及营销图任务 JSON 导出。生图接入需要授权参考图和团队配置的服务。

## 智果联调

1. 使用 `skills/commerce-product-research-v111/assets/` 中的清洗样本和 manifest。云端与本地必须校验同一快照摘要。旧目录已删除，不要恢复旧 Skill。
2. 在 .env.local 填写 AgentArts 网关 HTTPS 地址、Managed Agent 运行时名称和入站 API Key。密钥由各成员通过团队授权取得。
3. 用开发模式从回环地址打开页面。在 15–40 USD 选品后加入商品卡片，填写右侧创作要求并导出任务 JSON。无需云端联调时可用页面的本地演示区。
4. 未安装样本时跳过依赖实际目录样本的测试，安装后运行完整测试。团队服务器部署需另行配置鉴权。
