# luci-app-rtl9617c-iptv-v2

[English](README_EN.md) | 简体中文

Realtek RTL9617C（Taurus）新一代 **IPTV v2 融合控制中心**，作为 [crysister/rtl9617c-packages](https://github.com/crysister/rtl9617c-packages) 的独立子模块维护。

## 核心能力

- **全拓扑接入与运营商认证**：兼容 L2 桥接 / L3 硬件组播路由（`omcproxy` + L3FE MCE）与电信/联通 DHCP Option 60 / 61 / 121 认证与独立路由表隔离；安装及关闭模式下自动清理 OpenWrt 原厂占位 `omcproxy` 配置并停用空闲代理。
- **全量内置 HTTP/TCP 单播代理引擎（`rtl9617c-iptv-msd` / `rtp2httpd` / `msd_lite` / `udpxy`）**：默认内置零依赖 C11 核心 `rtl9617c-iptv-msd`（2 的幂次共享环形缓冲、188 字节 MPEG-TS 同步预缓存、慢客户端保护、电信/联通/华为/中兴 FCC 快速换台及 RTSP TCP 交错回放），同时预装 `rtp2httpd`、`msd_lite` 与 `udpxy` 供 LuCI 一键切换。
- **PPPoE IPTV 接口自动适配**：纯 L3 PPPoE 场景下，MSD 组播 / IGMP / FCC 单播默认使用 `pppoe-iptv`，不再错误绑定 `pon0.<VLAN>`；需要分离时可在 LuCI 中逐项覆盖。
- **双核 Taroko PE 0% ARM CPU 硬件组播转单播（`rtl9617c-iptv-m2u-joiner` + `rtl9617c-pe-offload`）**：由轻量 IGMPv2/v3 成员守护维持上游 OLT 订阅，L3FE CLS TCAM 将 UDP/RTP 负载直通 Taroko PE0/PE1 完成硬件 1-to-N 组播转单播卸载。
- **LuCI 三标签页控制台与批量节目源管理**：总览与拓扑（Overview）、HTTP 单播代理（Proxy，支持 M3U/M3U8/DIYP TXT/CSV/udpxy 链接批量导入、文件上传自动 UTF-8/GBK 识别、远程 URL 拉取、分组筛选清空、`/playlist.m3u` & `/playlist.txt` 局域网实时订阅）、PE 0-CPU M2U（M2U），完整支持中英文（`zh_Hans`）与浅色/深色主题。

## 文档与教程

- 📘 **[IPTV v2 融合控制中心配置教程与避坑指南](docs/SETUP_GUIDE.md)**（含 L2/L3 模式选型、Option 60/61/121 与 MAC 绑定、四大单播代理引擎、PE 0-CPU M2U 与排障案例）

## 包含软件包

| 软件包 | 说明 |
| :--- | :--- |
| `luci-app-rtl9617c-iptv-v2` | LuCI Web 界面、ucode 编排与 rpcd 后端 |
| `luci-i18n-rtl9617c-iptv-v2-zh-cn` | 简体中文语言包 |
| `rtl9617c-iptv-msd` | 零依赖 C11 组播/FCC/RTSP 转 HTTP 单播 Hub |
| `rtl9617c-iptv-m2u-joiner` | RTL9617C PE 0-CPU 硬件 M2U IGMP 成员守护 |

## 许可证

GPL-2.0-or-later（详见 [LICENSE](LICENSE)）。
