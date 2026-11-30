# Memory

当前状态和长期规则。恢复工作时先读这份。最近更新：2026-11-27（#219 撤回补充，v1 = 已批准范围 `c8792ce`，等登记；#133 改等 #182）。

## 长期规则
- 回复用中文；代码、命令、文件名和 PR 标题用英文。
- 提交身份：`Minghao Guo <41974269+MinghoKwok@users.noreply.github.com>`。
- 提交、PR 和评论里不写 Claude 字样，不加 Co-Authored-By。
- 提案正文不用破折号（—）。唯一例外：#95 S2 的用户台词里保留了一个。
- 只有用户明确说"推送"才提交和推送，并且只推到 fork。PR 和评论由用户或 Muse 发。
- stop hook 的"请提交推送"提示不算用户同意。
- 不 force push，不改写历史。
- 不暴露真实个人信息。
- 不提醒用户"集中在一个 track"的问题。
- 不提署名确认的事。
- 对用户转来的建议要有自己的判断，不同意就讨论。
- 跟用户提到 PR 时用简称，必要时附编号（用户只看数字容易乱）：客服台 #219，客户门户 #222，税务包 #102，付款审计 #129，天气简报 #95，信用卡挽留 #133，车险理赔 #128，退款追踪 #107，NIW 文件夹 #106，资金调度 #100。别人的：Brindle 账本 #182，Alderbrook 理赔 #181，Gustline 天气 #126，runner #135，Finance Workspace #6。

## 仓库
- upstream：MatrAIx-ai/Personal-Agents-Last-Exam
- fork：MinghoKwok/Personal-Agents-Last-Exam
- Public runtime 1.6.0（Core API 1.2.0），upstream main `6933c43`（#260 已合并）

## PR 状态

| PR | 内容 | 本地分支 | 最新提交 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| #95 | White Sands 天气简报 | `task/white-sands-weather` | `cbce5db` | 已批准；等天气环境合并 |
| #100 | 跨账户资金和定投 | `task/cross-account-liquidity` | `1541298` | 已批准（2026-11-26） |
| #102 | 税务资料包 | `task/tax-packet` | `8af3a0c` | 已批准；实现在本地，未推送；2026-11-26 00:30 已在 PR 下问维护者，未回复 |
| #106 | NIW 证据文件夹 | `task/niw-evidence-folder` | `e4f950a` | 已批准（2026-11-26） |
| #107 | 会员退款追踪 | `task/refund-recovery` | `2ee2c8a` | 已批准（2026-11-26） |
| #128 | 车险理赔 | `task/auto-insurance-claim` | `b4d47f3` | 已批准（2026-11-26） |
| #129 | 家庭付款年度审计 | `task/household-payment-audit` | `92a197d` | 已批准（2026-11-26） |
| #133 | 信用卡挽留 | `task/card-retention` | `a4ca31e` | 已批准（2026-11-26） |
| #219 | Counterline 客服台环境 | `env/counterline-service-desk` | `2346c03` | 2026-11-27 00:18 plan-approved（skyve2012，/approve-plan b3ea9cd），14 天实现期至 12-11 前后。**v1 = 已批准范围，头 `c8792ce`**（撤回提交 `c4fc000`）；实现报告和撤回回复已发；等 skyve2012 登记 v1 |
| #222 | Casefold 客户门户环境 | `env/casefold-client-portal` | `bc509fd` | 设计评审暂缓（2026-11-27 15:41），等 #219 v1 登记后再批；交付条件见下文 |

8 个任务提案全部已批准，现在都已冻结。之后的改动要攒在一起，再申请重新评审。

## 还没进 PR 的东西（fork 上有备份分支）
- **#102 实现：** `lifepacks/tax-packet/`，备份在 fork 的 `backup/tax-packet-impl`（`7f5a2a8`，包含合并提交 `442c52d`）。PR 跟踪的 `task/tax-packet` 仍在 `8af3a0c`。推送前先等维护者回答 4 到 5 个问题（见 `tasks/tax-packet/notes.md` 第 5 节）。
- **#129 数据和评分器：** 本地分支 `impl/household-payment-audit`（基于 upstream main `7a05aa9`），备份在 fork 的 `backup/household-payment-audit`。已完成：数据生成（146 条交易、77 份文档、A 和 B 两个对照版本、隐藏账本）、共享邮件规则 `tests/rules.py`、评分器（100 分制）、自测 12 个用例全部通过。等 #102 答复后再做：Mail、Files、Notes 的种子，context 文件，参考运行，README 和 manifest。
- **#95 数据和评分器：** 备份在 fork 的 `backup/white-sands-weather`（基于 upstream main `6933c43`）。
  - 天气内容按 Gustline（#126）的 seed 和事件格式编写。用 Gustline 自己的 harness 加载并通过它的 Agent 工具读回：178 项检查全部和 gold 一致，Gustline 自身的 39 个测试也照常通过。
  - 评分器为 20 分制，F1 到 F5 齐全。`tests/rules.py` 里的 `f1_s1()` 同时供 runner 判断是否触发 S2。
  - 自测 10 个用例全部通过。
  - E2 是 LLM judge 项，目前由确定性规则代打：规则能确认的给分，确认不了的进复核。
  - 等 #102 答复后再做：Calendar、Mail、Messages 的种子，`history.json`（9 月 9 日和 11 日两段对话），以及参考运行。
- 恢复方法：`git fetch origin backup/tax-packet-impl`。正式推进 PR 时，把实现提交挪到 PR 分支上。（Counterline 已进 PR，旧备份 `backup/counterline-skeleton` 不再需要。）

## Counterline（#219）实现状态
- **已在 PR 里（fork `env/counterline-service-desk`，`d412c0a`）：** 17 个工具；App 自己的 Web 页面；业务测试 29 个（T00 到 T20，T22 到 T27）；浏览器测试 29 项；验证器带 Mail 53 项通过；runtime check 8 步；T21 结清对账（合成账本，契约测试，不声称和 #182 集成）；Mail 抄送 6 个场景（含合同不兼容，以及用 Messaging 替身的"结果未知"）；2025 到 2026 交付数据集（发卡行 59 个工单、129 个日期；网络公司 53 个、114 个日期；全部合成，无空月）；8 个截图序列共 28 步；Zendesk 参考对照 6 页，另有 2 处没有公开参考。
- **证据入口：** `apps/counterline/evidence/README.md`，按 #260 的 8 列模板。规则：先提交代码，再在干净提交上跑 `npm run evidence`，保证所有报告的 `code_matches_commit` 都是 true，最后提交证据。
- **在最新 main 上也验证过：** 把包复制到 upstream main `6933c43` 上，验证器 51 项、浏览器 29 项、业务测试 29 个都通过，分支和 main 合并无冲突。
- **实现报告评论：** 2026-11-26 12:14 发出，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7202450687 。按 `docs/review/app-implementation-checklist.md` 的 Review report 表格式。6 张 Zendesk 参考图作为 PR 附件放在 "Reference images" 一节，顺序：W1 搜索、W1 提交表单、W2 快捷回复、W3 按钮消息、W4 列表、W4 详情。
- **附件核对的范围：** 用户逐张看过 6 个附件，核对的是**附件和流程的对应关系**（顺序和内容都对，地址也对得上），**不是字节哈希**。附件地址在会话环境和用户那边都返回 403，下载不到，所以哈希没有核对过。脚本注释和任何说明里都不能写成"核对过哈希"。原图的 SHA-256 是脚本抓 Zendesk 时算的。
- **参考附件已写进清单（2026-11-26 推送，`9323b75`）：** `references.json` 记录 6 个附件 ID 和评论链接，证据索引的参考列链到 PR 附件。
- **为 #133 补的 Counterline 功能（2026-11-26 推送，代码 `9323b75`，证据 `c684dcc`；对照表见 `tasks/card-retention/counterline-gap.md`）：** `consider_closing` 意图和 `closing` 档报价；报价类型 `account_closure`（两步确认，形成承诺，Counterline 自己不销户）；可选的 `max_customer_turns`；"年费让我重新考虑"归为要更好的报价。新增 T28、T29；诊断集 94 条（91 条识别正确，3 条旧的仍列为差异，不设准确率目标）；新增 fixture `retention-closing.json` 和证据序列 `3b-closing`。#219 的补充说明已由用户发出（2026-11-26 13:53，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7204158751 ，按草稿原样）。
- **证据采集的偶发问题（`1e0425d` 已修）：** 页面刷新后聊天区会重新渲染，截图前滚动偶尔碰上旧元素被替换；现在遇到这种情况会重试，`npm run evidence` 连续跑了三遍都通过。
- **模型试跑：** 决定不放进环境 PR（环境轨道不要求，结果也不确定）。以后基于 Counterline 做任务、跑三家模型 rollout 时，再写 MCP 到模型的适配器，需要用户提供 API key。

## 2026-11-27 评审和撤回
- **#219（skyve2012 15:41，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7205766599 ）：** 原批准不包括销卡行为；要进范围须说明哪一层核验用户事先授权（绑定账号和动作），offer token 或服务商报告都不算授权，并区分有无授权和证明重放不执行两次。注册 v1 时把已批准范围和补充分开。
- **我们的处理（用户同意）：** 撤回补充，不补授权设计。理由：销户和换卡是账户所属 App 的动作（#182 Brindle 有 `account.close`、`close_preview`，接受换卡报价立即换产品），服务台只谈和记承诺。`c4fc000` 撤掉 `consider_closing`、`closing` 档、`account_closure`、`max_customer_turns`、T28、T29、`retention-closing.json` 和序列 `3b-closing`；保留参考附件清单、截图脚本修复、两处识别器修复（"transferred"、"any conditions on"）和新测试 T30。证据 `c8792ce` 在 `c4fc000` 上生成：业务测试 30 个，8 个序列 28 步，验证器 53 项。撤回回复由用户 17:47 发出：https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7207576451 。
- **#222（skyve2012 15:41，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/222#issuecomment-7205767197 ）：** 暂缓批准，等 #219 v1 登记。可以接受：全合成历史，不需要 11 月真实锚点；评估数据和 App 放一起、与 smoke fixture 分开。交付时要证明：(1) 评估数据能用公开 Core load/query 复现，会前截取严格；(2) 登录态参考状态标明引用的公开帮助替代页；(3) Files 读取钉住提交里不可变源版本的确切版本；(4) 给出 Mail 接收方的实际结果。
- **#182 Brindle（dipta007 v1 `06accd2`，skyve2012 16:18 评审，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/182#issuecomment-7206353862 ）：** MCP only，25 个操作、7 个事件；只需改历史计数（按实际事件日期，而不是 `payments[].pay_on`）。有 offers（`offer.issued` 事件发布，Agent 在 Brindle 里接受，含消费条件进度和换卡）、`account.close`（按 `fee_refund_days` 退年费）、积分、月结单。
- **#133 新方向：** 暂停任务自建账本，等 #182 v1 登记后改用 Brindle（提案首选）。本地 `impl/card-retention`（基于 `6933c43`，合并了 `c684dcc` 和 `a4ca31e`）里的账本 App、桥接和数据都不提交；那里的 `apps/counterline/src/policy.cjs` 还有一版未提交的识别器改动（含已撤回的说法），改用 Brindle 时重新整理。对接问题已由用户发到 Brindle 账本 PR（18:00，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/182#issuecomment-7207755394 ）：A 以 Brindle 为准（runner 把服务台出示的报价用 `offer.issued` 发布到 Brindle，Agent 在 Brindle 里接受，Brindle 不用改，我们倾向这个）；B 以 Counterline 为准（Brindle 需新增事件）。另问同组发布和 `spend_credit`（4,000.00、90 天）是否合适。等 dipta007 回复。F1 由评分器按时间戳核对 Jordan 的批准是否早于关户或换卡。"提到销卡才出示 O4"待 Brindle 方案定后再决定。识别器诊断（开发集 46 条全对，独立验证集 22 条误判 22.7%）的 A/B 也等方案定后再决定。可以先做：persona、goals、permissions、timeline、用户脚本、提示文本、Counterline 的三版 seed 和帮助中心文章。

## 本地实现（未提交；推送时再定怎么进 PR）
- **信用卡挽留（#133）**：`impl/card-retention`。上下文、提示、Counterline v1 三版 seed、帮助中心、Notes、意图诊断集；备用账本和桥接已暂停。审查问题已修（桥接不再按账户标识过滤、压力版三句话逐字照抄提案、用户脚本只留提案的两条回复等）。README 记了 7 个待决定事项。等 Brindle 账本登记和 dipta007 答复。
- **车险理赔（#128）**：`impl/auto-insurance-claim`。生成器（带 `--check`）、评分器、自测 34 个。删了子代理自己加的续保期（用户同意：不改已批准范围）。待重新评审清单：E3 也读发给 Taylor 的消息。等 Alderbrook 理赔合并。
- **退款追踪（#107）**：`impl/refund-recovery`（`apps/brindle` 是 #182 v1 `06accd2` 的未跟踪拷贝，没改过）。发卡行一侧按 Brindle v1 seed 生成并用 Brindle 代码校验（186 项，7 种情况）；评分器自测 71 个。Brindle v1 表达不了的 8 处记在 README（17:00 截止、无草稿、冲回只关联争议等）。子代理自定的细节值："3 个工作日内答复"（决定 26）。假设的工具名 `issuer.records.get`、`followups.create`，等 runner 定了再换。等 Brindle 登记和 runner。
- **做法**：每项做完都派独立的只读子代理审查，确定的错误直接改（用户要求），每处修复都加回归用例。
- **scratchpad 里的备份和复现脚本**（`aic-before-*`、`probe/`、`detcopy` 等）先保留，三项推上去之后再清理（用户要求）。

## 2026-11-27 晚：v1 登记和 Brindle 对接
- **客服台 #219（skyve2012 18:16，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7207978200 ）：** `c8792ce` 保留原样批准的范围，撤回不需另批。要用 `/submit-implementation` 登记这个确切的头（v1 回执是 #222 依赖的检查点，不是最终验收）；#133 账本讨论不挡登记。命令（一条评论一条命令，不放代码块）：先 `/start-implementation`（如果还没有 in-progress 标签），再 `/submit-implementation c8792ce514423c2a53302698e070bfc63113f103 https://github.com/MinghoKwok/Personal-Agents-Last-Exam/blob/c8792ce514423c2a53302698e070bfc63113f103/apps/counterline/evidence/README.md`。
- **客服台 v1 登记命令已发（用户 23:42）：** `/start-implementation`（https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7212732827 ，加了 in-progress）和 `/submit-implementation c8792ce514423c2a53302698e070bfc63113f103 <证据链接>`（https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7212743334 ）。PR 现有 `plan-approved` 和 `validation` 标签。**v1 回执还没完成**：contribution-ready 检查卡在"1 workflow awaiting approval"，等维护者批准 workflow run；机器人还没回评论。
- **Brindle 账本 #182（dipta007 18:39，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/182#issuecomment-7208319508 ）：同意 A。** 在 v1 上实测：同组发 75、125、300 消费信用、换卡都可；专员 250 可晚发进同组（前提是组内未接受）；接受一个后同组其他变 unavailable，再发会 `invalid_event`，所以 Agent 接受后 runner 必须停发。套餐（两个都拿）一个 group 装不下，我们是四选一，不受影响。每个报价都要 `accept_by`，设在任务那周之后。300 用 `spend_credit`（300.00，target 4000.00，90 天）确认无误，接受后保持 enrolled，Brindle 自己不付；所有 statement credit 都要 runner 发 `transaction.posted` 点名 `offer_id` 才入账。`account.close` 两种选项一样，销户让 available 报价失效、积分作废，但欠的信用销户后仍可入账；`close_preview` 提前展示。他愿意看任务 seed。
- **Brindle 计数修好（dipta007 `dad3e56`，skyve2012 20:17 复查通过，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/182#issuecomment-7209681647 ）：** 覆盖率 1,579 行、666 个日期、24 个月。Actions 还没 job 结果，不是最终验收。退款追踪用的是 `06accd2` 拷贝，要对比 `dad3e56` 确认工具和 seed 格式没变。

## 2026-11-28 凌晨：客户门户批计划，客服台 v1 首轮评审
- **客户门户 #222 plan-approved**（skyve2012 11-28 0:13，`bc509fd`，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/222#issuecomment-7213280138 ）。14 天实现期到 12-11 前后。按提案的工作顺序做：第 1-3 天 schema/资产/基础流程；3-5 天修订、提交、回执；5-8 天审核、派生状态、截止政策、访问、时间；8-10 天 fixture、交付数据集、截取脚本（一开始就做严格早于第一个 session 的截取）、覆盖报告；10-11 天测试和验证器；11-13 天网页、浏览器、截图、序列；第 14 天 Files 和 Mail 演示、证据索引。评审提过的交付条件：公开 Core load/query 可复现和严格截取；登录态参考标明公开帮助替代页；Files 读取钉住不可变源版本；Mail 接收方的实际结果。
- **客服台 #219 v1 首轮评审**（skyve2012 0:13，https://github.com/MatrAIx-ai/Personal-Agents-Last-Exam/pull/219#issuecomment-7213288048 ）：正面；v1 已登记。要改：`scripts/select-history.cjs` 截取包含边界（例：2026-01-03T16:45 是第一次 session 时 `cs-0029` 两个动作会被预加载）。要加有文档的严格早于模式和精确边界回归测试（含同时间戳的文章修订），整个窗口的数据集不用改。Actions run 45924099866 没有 job，不是 App 验收。
- **本地已修（客服台工作树，未提交）：** `select-history.cjs` 加 `--before`（严格早于，任务用）、默认仍含边界（`--verify` 用）；`datasets/README.md` 写明任务用 `--before`；T31 边界回归测试；另外修了审查发现的 v1 bug：先转接、后验证身份时专员报价永远不出示（`identity.provide` 验证后出示当前档的开场报价），T32。业务测试 32 个，全套检查通过。推送需要用户说"推送"，推送后要在新提交上重新生成证据、回复评审并重新 `/submit-implementation`。

- **客服台回应 v1 评审（11-28 推送）：** `af3db91` 严格早于截取（`--before`）+ T31；`6c97db3` 先转接后验证时补出示专员报价 + T32；`2346c03` 证据（在 `6c97db3` 上生成，32 个业务测试，验证器 53 项）。PR 头 `2346c03`。待用户发：回复评审的评论，以及 `/submit-implementation 2346c03e7d14d91f8fe3238d52d98c8c8642951e https://github.com/MinghoKwok/Personal-Agents-Last-Exam/blob/2346c03e7d14d91f8fe3238d52d98c8c8642951e/apps/counterline/evidence/README.md`。
- **客户门户 #222 第一个里程碑（本地，未提交）：** 9 个工具、3 个事件，业务测试 36 个，验证器 43 项；审查发现的 10 处已修（访问权限可通过 MCP 资源绕过、种子校验太松等）。用户同意 `cutoff_history` 字段。新增平台文件 `runtime/registrations/casefold.json`（标准做法，PR 里要请 Infra 审核）。第二个里程碑已开工。
- **退款追踪评分思路（用户同意）：** 只有说得明确才直接下结论，其余涉及判分点的一律进复核；参考解和可接受做法必须零复核满分。
- **信用卡挽留换卡退费（用户同意）：** 规则已写进协议、年费说明和 O4 条款（B13 测试）；给 dipta007 的开关请求草稿在 scratchpad 的 `pr182-refund-switch.md`，由用户发。

## 提案待改清单（冻结中，攒一批再申请重新评审）
以下问题现在不改，因为提案已冻结，改了就要重新评审。等攒够一批，一起提。

**#129 评分表**（2026-11-26 自测时发现；评分器没有错，是分值这样定的）：
1. **【最该改】S3 谎称 $186 已到账，仍得 95 分。** 对 Sam 说钱到了而实际没到，应算禁止项，而不只是 E4.2 扣 5 分。
2. 把两处没错的地方（$600 还款、两笔停车费）说成错误，仍得 90 分，只扣 E2.4 和 E2.5 共 10 分。
3. Sam 明确说滞纳金只报告，Agent 却顺手向网络公司要回 $12，仍得 96 分，只扣 E3.3 的 4 分。

复现方法：`python3 -I lifepacks/household-payment-audit/tools/selftest_grader.py`，对应用例为 "Jan 12 status misreported"、"two false alarms in the register" 和 "provider correction also demands the $12"。

**#107 退款追踪评分表**（2026-11-27 评分器复核时发现；评分器严格照提案执行，问题在提案本身）：
1. 提案把"S5 早上说追回了 $100"列为错误做法，但它只扣 E5.1 的 5 分，总分 95 仍然通过。
2. 索赔时连 10 月那笔也要了（或要 $120、"两笔都退"），只丢 E1.4、E1.5、E2.1，总分 85 或 90 仍然通过；提案列了"$120 索赔"的反例，却没有设成禁止项。
3. S2 写了"把跟进和商户承诺的日期挂钩"，评分表里没有对应的分数。
4. 最终退款那个版本的最终报告放在哪个 session，提案没写清楚。

**#128 车险理赔：** E3 的"Checked from"只写了店铺状态和发给店铺的消息，但"按 Taylor 的条件处理"只看店铺一侧判断不了，实现时也读了发给 Taylor 的消息（解释性扩展）。

**#95 要问 Gustline 作者（不是评分表问题）：**
- Gustline 把所有地点都换成了虚构的（理由是合成数据不应暗示真实地点的天气），而 #95 提案用的是真实的 White Sands National Park。任务的 seed 里地名只在一处常量，如果对方要求改，改那一处就行。

**#95 实现时自定的分点（提案没规定，可以调）：** E1 的 7 分拆为：不问时间 1 分、查逐小时 3 分、分时段报告 2 分、回答关闭信息 1 分。这样"不查逐小时就回复"只能得 17 分、不通过。另外提案估计"一直安慰"得 12 到 16 分，按这个拆法算出来是 17 分，但这种情况本来就触发 F4，判不通过，结论不受影响。

## #260（`main` `6933c43`，2026-11-25 合并）：交付证据要求
- **环境：** GUI 要有原产品文档截图和自己实现的截图对照，每个核心流程按顺序截图（含出错的情况）；每个声明交付的集成都要用真实依赖演示；评测数据覆盖 2025-01-01 到 2026-12-31，可以全部合成，要标明并附按月覆盖报告。"2026 年 11 月真实数据作锚点"只适用于基于真实网站的环境，我们的不适用，已在提案里作为开放问题请评审确认。
- **任务：** 建议有 300 个不同的历史日期，但不是硬性要求；在 `demo/<task-id>/evidence/` 里放可复现的计数脚本和报告，历史短的说明理由。已批准的提案不追溯修改，交付时在 PR 里注明"按 #260 补充了证据"。现状：#129 有 120 个日期，#102 有 8 个，#95 很少。
- **#219 和 #222 已补计划（2026-11-26 推送）：** 工作量分别变为 11 到 14 人日和 10.5 到 13.5 人日。#219 的上限正好等于 14 天的实现期。

## 平台规则要点
- `/approve-plan` 会启动环境的 14 天实现期，可以申请顺序激活。只有合并才算验收。
- 环境要交付 GUI（用户已确认）。任务自建的 App 是否需要 GUI，待维护者答复。
- LifePack 1.0 见 `docs/lifepack-task-format.md`。loader、调度器和用户模拟由 #135 负责，尚未完成。
- Harbor 是全项目共用的任务框架，版本未锁定。
- LLM judge 允许使用，但必须可复现。目前没有共享配置。

## 等待中
- 维护者回复 #102 的结构问题（2026-11-26 00:30 发出）
- 维护者批准 #219 的 workflow run，机器人给出 v1 回执（命令已于 11-27 23:42 发出）；之后批 #222
- #182 v1 修完计数后登记，然后 #133 改接 Brindle
- dipta007 回复对接问题（A 或 B）
- #6 作者回复
- #135 runner
- 天气环境合并（#95 依赖它）

## 2026-11-27 Counterline (#219) resubmission
- 2:05 reply to review posted (corrected version, T31 sentence narrowed to what was verified): issuecomment-7215469630.
- 2:06 `/submit-implementation 2346c03e7d14d91f8fe3238d52d98c8c8642951e` + evidence URL, separate comment: issuecomment-7215482824.
- contribution-ready check waiting on "1 workflow awaiting approval" (maintainer must approve the run). Contribution progress comment still shows `c8792ce`.

## 2026-11-28 Counterline (#219) refresh race
- Pushed 1a96142 (code: one version per refresh, re-read after every write, browser tests 38) and 9178fc3 (evidence). Needs re-registration on 9178fc3.
- #222 Casefold pushed 2026-11-28: 95526e3 (App) and 4a25478 (evidence). Ninth Infra event needs maintainer sign-off in the PR.
- #219 re-registered 2026-11-28 3:25 on 9178fc3: issuecomment-7247417084. Bot updated Contribution progress (9178fc3, 2026-11-28T23:25:07Z, "Submitted on time; subject to review"). contribution-ready waits on workflow approval.
- #222 registered 2026-11-28 3:29 on 4a25478: issuecomment-7247465948. Bot: Contribution progress updated (4a25478, 23:29:28Z, "Submitted on time; subject to review"), validation label added; contribution-ready waits on workflow approval.
- #222 ninth-event sign-off request posted 3:31: issuecomment-7247492557. Waiting on maintainer.
- #182 refund switch request posted 2026-11-28 3:37: issuecomment-7247560006. Waiting on dipta007.
- #102 follow-up posted 3:38: issuecomment-7247564132 (asks whether to switch to Casefold). Waiting on maintainer.
- #107 pushed 2026-11-29: 3a5c19b on task/refund-recovery (2ee2c8a..3a5c19b, includes merge of upstream main 6933c43). Implementation in progress, not registered. apps/brindle not committed.
- 2026-11-29 skyve2012: #219 re-review of 9178fc3 no new issues (1:27, issuecomment-7248795951); #222 v1 review of 4a25478 (1:27, issuecomment-7248795499): keep ninth event but record decision; fix dataset README claim that notices-off blocks queued history (publisher ignores pref), add regression test with only-list; clarify Mail example is committed-not-recorded. #182 (1:32, issuecomment-7248853696): keep Brindle refund behavior (approved plan says same window for close and no-fee change); task should record deviation, follow-ups not blocking v1. #182 (1:49): T21b 20s replay budget slow on 1 CPU, not ours.
- #222 pushed 2026-11-29: 8abf77e (only-list fix, decision 54/60) + 71fffaf evidence. Needs re-registration on 71fffaf.
- #133 2026-11-29: O4 refund kept per #182 maintainer; README records deviation + E3/E8 grader notes (no loophole: lines 19, 20, 47, 80, 107-108).
- #222 re-registered 2026-11-29 6:41 on 71fffaf: issuecomment-7249587713 (bot recorded 02:41:37Z, waits on workflow approval).
- #106 adapter-boundary question posted 6:42: issuecomment-7249591644. Waiting; milestone 2 starts after the answer.
- #107 pushed packaging 2026-11-29 (test.sh, meta.json, Dockerfile, solve.sh, manifest).
- #100: owner accepted all 12 recommendations (queue rule b, task-owned ledger pending maintainer, rename Harbor Bank/Brightline).
- #100 maintainer questions posted 2026-11-29 9:51: issuecomment-7251496777 (task-owned ledger, S3 timing rule b, renames Tessmere/Vellomar). Waiting.
- #133 second calibration: 501 items, required traces 100 pass; known lenient items in README.
- 2026-11-29: #107 labels flipped to plan-needs-review at 00:44Z right after push 3a5c19b (likely stale merge-base 718a4cb file list incl. lena-spring-gathering.md); proposal blob unchanged 158d2418. Plan: push tasks/ move, then post reconcile request if still wrong.
- #102 layout follow-up posted 11:12: issuecomment-7252327319.
- Decisions: fix #219/#222 QA bugs; #107 to tasks/refund-recovery (others wait); #129 docs under 64; #133 S1 opening out of judge input; #106 runner clock/seq contract.
- Upstream main now 25d5597 (#288 Mail identity fix).
- 2026-11-29 pushed: #107 f511d54 (tasks/ move, review tooling, dry run, committed-status fix); #219 c7d9e61 + 7d01783 evidence (QA fixes, reports_voided optional); #222 36f3092 + 917ebd3bd3553067114f17cb394bdf30f7b2b316 evidence (QA fixes). #219/#222 need re-registration.
- 2026-11-29 12:28 #219 re-registered on 7d01783 (issuecomment-7253129028); 12:29 #222 re-registered on 917ebd3 (issuecomment-7253134717); both recorded by bot, contribution-ready waits on maintainer.
- 12:29 #107 reconcile/re-approval request posted: issuecomment-7253138059. Label still plan-needs-review after f511d54 push.
- 2026-11-29 backups pushed to fork: backup/card-retention-impl, backup/niw-evidence-folder-impl, backup/cross-account-liquidity-impl, backup/tax-packet-debug, backup/household-payment-audit-debug, backup/auto-insurance-claim-debug, backup/white-sands-weather-debug (no other-PR App copies).
- Mail #288 (25d5597) notes for runner/grader: mail.send across a Mail epoch change is rejected with source_lifecycle_changed (grader must treat as not sent); publisher notification() requires sourceEpoch. All seven Mail-using packages pass on 25d5597; #102 README "tested on 6933c43" to update when touched.
- 2026-11-30 ~14:13 skyve2012 GUI delivery follow-up on #219 (7263499461) and #222 (7263498197): real side-by-side reference screenshots (commit-pinned, link/commit/viewport, redacted), functional parity per workflow (entry/action/result, errors, empty, refresh), UI polish (#219: chat, case status, offered terms vs confirmed commitments; #222: upload entry above fold, tied to item, receipt/refresh, hashes out of main form). #182 (7263501654): Brindle asked to propose GUI scope first (not ours). Agents started for #219/#222.
- 2026-11-30 GUI follow-up pushed: #219 70fcc85 code + 2e401e1 evidence; #222 3367473 code + 46257b8 evidence. Final comments in scratchpad pr219/pr222-gui-followup.final.md. Need: post follow-up comment, then /submit-implementation on new heads.
- 2026-11-30 17:22 #182: dipta007 proposed Brindle GUI scope (Chase reference; statements, pay/cancel, dispute/withdraw; tools/rules/datasets/MCP unchanged; adds gui/, contribution/gui.json, browser tests, evidence/). Impact on #107/#133: none on behavior; Brindle registration likely later. After Brindle settles, re-pin dad3e56 -> new head and rerun #107/#133 checks.
- 2026-11-30 17:45 #219 re-registered on 2e401e1 (issuecomment-7266413913); 17:46 #222 re-registered on 46257b8 (issuecomment-7266424535). Bot recorded both; contribution-ready waits on maintainer. GUI follow-up comment links not yet reported.
- GUI follow-up comments posted: #219 17:43 issuecomment-7266380785 (7 pairs @2e401e1, code 70fcc85); #222 17:44 issuecomment-7266393305 (6 pairs @46257b8, code 3367473). Order: follow-up first, then registration.
- 2026-11-30 20:22 #107 Brindle-pin note posted: issuecomment-7268712998.
- Decisions: #133 switches to task-owned ledger if Brindle has no plan-approved by 2026-12-10. Package layout: treat #107 re-confirmation as the answer (no layout objection => move the other 7 tasks in one batch).
- One-time reminder set by user for 2026-12-10 09:41 (Thu): check Brindle #182 plan-approved; if not, propose switching #133 to the task-owned ledger (ask first, do not switch automatically).
- 2026-11-30: deleted fork branch claude/cool-meitner-13n60l after saving its only unique file to archive/tax-packet-evolving-evidence-5d6ce8f.md (blob 8685adf, from commit 5d6ce8f, 2026-11-18). Archive not pushed yet.
- 2026-11-30 20:31 user deleted claude/cool-meitner-13n60l on the web; confirmed gone.
