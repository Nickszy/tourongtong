# 投融通（IMS）AI Skill + invest-cli

这是一个面向投融通直投业务的完整 GitHub 仓库。客户可以用自然语言让 AI 查询或操作项目、估值、现金流和工作流表单；AI 负责登录引导与确认，`invest-cli` 负责真正访问 IMS、生成预览、执行写入和复读校验。

> 当前唯一支持的安装方式是**完整克隆本仓库**。不要只复制 `.claude/skills/invest-biz-ops/SKILL.md`：Skill 需要同版本的 `cli/` 执行器。

## 环境要求

- macOS 或 Linux
- Node.js 20 或更高版本
- npm
- 可以访问所在机构的 IMS：`https://ims.hzbank.com.cn:9110`
- 一个能接收验证码的系统登记手机号

## 安装

```bash
git clone <本仓库 GitHub URL> tourongtong
cd tourongtong
npm --prefix cli ci
npm --prefix cli run self-check
```

自检会确认：

- Skill 文件、CLI 与 lockfile 完整；
- Skill/CLI/lockfile 版本一致，不兼容时给出完整仓库升级指引；
- Skill 只用仓库相对路径 `cli` 定位执行器；
- Node.js 版本满足要求；
- `invest-cli --help` 与 `--version` 可以运行；
- 登录状态可以安全读取，且不会输出 token。

Skill 位于：

```text
.claude/skills/invest-biz-ops/SKILL.md
```

在支持项目级 `.claude/skills` 的 Claude 环境中，从仓库根目录启动即可加载。若宿主要求手工注册 Skill，请注册上述目录，但仍需保留完整仓库结构，使 Skill 可以通过 `npm --prefix cli run cli -- ...` 调用 CLI。

## 第一次使用

不需要先学习命令。直接对 AI 说，例如：

- “查一下投融通里的云深处项目”
- “告诉我系统里有多少个直投项目”

AI 会主动：

1. 检查本地登录状态；
2. 未登录时询问手机号并发送短信验证码；
3. 再询问验证码并完成登录；
4. 登录成功后告诉你当前项目总数、能力菜单和可直接使用的对话示例；
5. 继续处理你原先提出的业务需求。

AI 不会要求你在对话里提供操作员 ID、token、Cookie 或 JSESSIONID。

## 当前能力

- **项目**：查询、查看、改名、补充已验证字段、删除；项目创建可生成字段来源预览，但企业主数据查询/稳定标识复读契约完成前禁止正式创建；
- **估值**：列表、详情、删除；新增/修改必须同时明确公司估值和项目估值，CLI 不自动猜公式；
- **现金流**：列表、已有账户上下文下的新增、修改、删除；缺账户时只展示待契约的联动计划，不自动创建；
- **表单**：查询工作流表单模型和字段。

所有写操作默认只做**预览**。只有你针对当前预览明确确认后，AI 才会使用 `--apply` 正式执行，并在写入后重新查询系统验证结果。删除操作不可逆，会额外展示明确警告。

以下关联能力仍在补契约，当前不会猜测执行：

- 创建项目时从企业主数据自动解析 `companyNo/companyId`；
- 修改公司估值时按权威规则同步项目估值；
- 现金流缺少账户时自动匹配或创建账户。

详见 `docs/invest-business-integrity.md`。

## 手工登录与诊断

通常由 AI 自动引导；需要排障时可手工运行：

```bash
# 机器可读状态（不含任何密钥内容）
npm --prefix cli run cli -- login status --output json

# 发送验证码
npm --prefix cli run cli -- login send --phone <11位手机号>

# 验证并保存凭据
npm --prefix cli run cli -- login verify --phone <手机号> --msg-code <验证码>

# 清除登录凭据
npm --prefix cli run cli -- login clear
```

登录成功后，`operNo` 和 token 保存在 `cli/.env.local`，文件权限为 `0600`，且被 Git 忽略。环境变量可以覆盖本地文件。

## 本地数据与安全边界

- 登录凭据：`cli/.env.local`（Git 忽略，权限 `0600`）
- 真实接口响应快照：`cli/snapshots/`（Git 忽略；用于写后核对）
- CLI 输出和错误会隐藏 token/JSESSIONID
- 未封装的写接口禁止绕过 CLI 用 curl 或手工 HTTP 调用
- token 过期时重新走手机号验证码登录，不重试旧 token

## 开发与验证

```bash
npm --prefix cli run typecheck
npm --prefix cli test
./scripts/check-invest-skill.sh
```

发布前还应在专用测试数据上完成：登录、只读查询、预览、客户确认、正式执行、复读验证的端到端闭环。

## 卸载或清理

先清除本地凭据：

```bash
npm --prefix cli run cli -- login clear
```

按需删除 `cli/snapshots/`，然后删除仓库目录即可。不要把 `.env.local` 或 snapshots 上传到 GitHub、工单或聊天中。
