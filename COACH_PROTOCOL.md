# GuitarAssist Harness & AI Coach Protocol (v1.0.0)

本文档定义 **GuitarAssist** 的固定数据格式、校验规则与协作契约，供任意 AI Agent / Harness / 外部 LLM 稳定读写练琴计划与练琴记录。

---

## 1. 数据目录与唯一真相源

所有持久化数据均位于 `data/` 目录，与 `schemas/` 下的 JSON Schema（Draft 2020-12）严格绑定：

| 文件 | Schema | 职责 |
| :--- | :--- | :--- |
| `data/profile.json` | `schemas/profile.schema.json` | 学习者客观画像（调弦基准、器材、目标风格、当前物理/进度约束） |
| `data/plan.json` | `schemas/plan.schema.json` | 当前课表（多档时长套餐 `routines` + 练习列表 `exercises`） |
| `data/logs.json` | `schemas/logs.schema.json` | 练琴遥测记录（只追加 `entries`，包含真实 BPM、把位、OMC 次数、时长、备注） |
| `data/backups/` | — | 每次通过 API/UI 导入覆盖前自动生成的历史备份 |

---

## 2. Harness 标准工作流

### 读取状态（制定或更新计划前）
1. 运行 `npm run export:brief` 获取确定性汇总（或直接读取 `data/profile.json`、`data/plan.json`、`data/logs.json`）。
2. 检查 `plan.status`：
   - `"template"`：当前为初始化示例模板，尚未生成正式计划。
   - `"active"`：当前为正在执行的正式计划。

### 更新计划（生成或修改 `data/plan.json`）
1. 修改 `data/plan.json`（或通过 `POST /api/import/plan` 提交 JSON）。
2. 保持 `schemaVersion: "1.0.0"`，并更新 `updatedAt`（ISO-8601 UTC/带时区时间）与 `planId`。
3. 所有 `routines[].items[].exerciseId` 必须存在于 `exercises[].id`。
4. 所有带 `tab` 的练习，其 `steps[].step` 必须 `< tab.totalSteps`，且如果开启 `fretShift`，`defaultOffset` 必须在 `[minOffset, maxOffset]` 之间，所有移位后的有效品位须落在 `[0, 24]` 内。
5. **必须运行确定性校验**：
   ```bash
   npm run validate
   ```
   退出码为 `0` 才代表数据合法、引用完整且前端可安全渲染。

---

## 3. 固定格式导入 / 导出接口（HTTP API & Web UI）

本地服务默认监听 HTTP `3456`（可选 HTTPS `3457`）：

- `GET /api/state` — 返回 `{ profile, plan, logs, summary }`
- `GET /api/export/bundle` — 导出固定格式 `guitar-assist-bundle` (`schemas/bundle.schema.json`)
- `GET /api/export/brief` — 导出固定段落格式的 Markdown 教练摘要（附机器可读 JSON 指标块）
- `POST /api/import/plan?dryRun=true|false` — 严格 Schema 校验 + 语义检查，返回变更预览（Diff）；`dryRun=false` 时自动备份旧文件到 `data/backups/` 后写入
- `POST /api/import/bundle?dryRun=true|false` — 导入完整 bundle（profile + plan + logs），同样支持 dryRun 与自动备份
- `POST /api/logs` — 追加单条练琴记录（经 Schema 校验）
- `DELETE /api/logs/:id` — 删除指定记录

---

## 4. `plan.json` 关键字段说明（仅包含真实驱动功能的字段）

- `mode`:
  - `"metronome"`：以节拍器 / 鼓机 / 动态 TAB 播放器为主控。
  - `"omc"`：以 1 分钟转换计次器为主控（配合 `omcPairs` 与可选 `chords` 指型图）。
  - `"timer"`：以通用倒计时器为主控。
- `fretShift`:
  - 开启后，界面自动出现把位平移滑块；所有 `tab` 中的数字品位与合成示范音实时偏移 `offset` 品（`"x"` 闷音不偏移）。
- `tab`:
  - `string`：`1`（1 弦高音 E）到 `6`（6 弦低音 E）。
  - `fret`：`0..24` 整数，或 `"x"`（制音/切音）。
  - `stepsPerBeat`：`1`（4 分）、`2`（8 分）、`3`（三连音）、`4`（16 分）。
- `chords`:
  - `frets`：长度为 6 的数组，**索引 0 为 6 弦（低音 E），索引 5 为 1 弦（高音 E）**；`null` 表示不弹/消音，`0` 表示空弦。
- `instructions` / `graduationCriteria` / `references`：均为可选字段，界面按数据原样渲染，无硬编码文案。
- `poolStatus` & `masteryTarget`（滚动练习池与客观达标线）：
  - `poolStatus`：`"active"`（主力在练）、`"maintenance"`（已毕业偶尔复习）、`"graduated"`（已毕业）。
  - `masteryTarget`：结构化毕业门槛，支持 `minBpm`、`maxStartFret`、`minOmcCount`、`minSessions`（需达标次数，默认 1）以及 `requireAllInSingleSession`（为 `true` 时要求同一次记录同时满足 BPM 与把位要求，避免高把位飙速 + 低把位慢弹误判毕业）。
  - App 与 `npm run export:brief` 会自动对比 `logs.json` 计算每个练习的 `overallPct` 和 `readyToGraduate`，供 Harness 精确决定替换哪一项。
