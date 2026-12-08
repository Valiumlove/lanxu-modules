# Lanxu Modules

[Lanxu Space](https://lanxu-space.pages.dev) 的 Surge 模块目录与可用性镜像。

本站模块区原先整体依赖第三方聚合站 son.zhiaon.top 的目录与文件托管；本仓库把目录收归自持：条目改为直接指向各模块作者自己的 GitHub 仓库，作者处已无对应原文件（或直连失效）的条目由本仓库镜像兜底。聚合站关停不再影响本站模块区。

## 目录构成

目录文件是 `data/modules.json`，共 **1,550** 条，每条保留原目录的全部元数据（名称、说明、作者、分类、标签、版本等），并多一个 `source` 字段标明取数方式：

| source | 条数 | 含义 |
| --- | ---: | --- |
| `author` | 1,388 | `rawUrl` 直连作者仓库的原文件（raw.githubusercontent.com） |
| `mirror` | 162 | 作者处无对应原文件，`rawUrl` 指向本仓库 `m/<slug>.sgmodule` |

上游共 **48 个 GitHub 仓库**，逐仓出处与许可证声明情况见 [LICENSES/THIRD-PARTY-NOTICES.md](LICENSES/THIRD-PARTY-NOTICES.md)。

## 目录怎么维护

`scripts/sync.mjs`（零依赖 Node）每日由 GitHub Actions 自动运行（北京时间 09:07）：

- 对每条 `author` 条目抓取上游原文件，与 `cache/` 里的 last-known-good 副本比对内容哈希：有更新就刷新副本，并按文件头 `#!version=` 同步条目的 `version` / `updatedAt`。
- 上游抓取失败（404 / 网络错误）且 `cache/` 有副本时，条目自动翻转为 `mirror`：副本进入 `m/`，`rawUrl` 改指本仓库。没有副本则保留原条目并告警——**同步永远不删条目**。
- `mirror` 条目只校验 `m/` 文件存在且非空，不自动翻回。
- 播种（一次性）：`mirror` 条目若 `m/` 与 `cache/` 都没有可用文件，同步从旧聚合站取回其最后托管版本（校验非空且含 `#!name=` 或节标题）写入 `m/` 与 `cache/`；旧站取不到则回退本机旧镜像目录，再失败仅告警并保留条目。此路径只为建仓初期补齐缺口，日常同步不依赖旧站。
- 结果条目数低于输入的 95% 时整轮中止，不写任何文件。

`cache/` 保存全部 1,550 条的 last-known-good 副本（当前 1,547 份），是 `author` 条目日后能翻转为镜像的凭据。3 条 `mirror` 条目（`weibo-self`、`xiaohongshu-self`、`mitm`，作者处原文件已失效）在建仓时暂无 `m/` 与 `cache/` 副本，将在首轮同步时由播种步骤补齐。

本地手动运行：

```bash
node scripts/sync.mjs            # 正式同步
node scripts/sync.mjs --dry-run  # 只报告，不写文件
```

## 权利与下架

模块文件的权利归原作者所有，详见 [LICENSE](LICENSE)（范围声明 + 本仓库自有代码/文档的 MIT）与 [CAUTION.md](CAUTION.md)。原作者要求下架的，开 Issue 核实后立即移除。
