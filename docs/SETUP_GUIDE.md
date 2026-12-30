# RTL9617C IPTV v2 融合控制中心配置教程与避坑指南

> 本文档面向 `luci-app-rtl9617c-iptv-v2`（LuCI 菜单：**PON / 光猫 → IPTV v2 融合**，亦可从 **网络 → IPTV v2 融合** 进入），涵盖原厂机顶盒透传、L3 全屋融合、运营商 DHCP Option 60/61/121 与 MAC 绑定鉴权、四大 HTTP 单播代理引擎以及 Taroko PE **0% ARM CPU 硬件 M2U 卸载** 的完整配置与排障经验。

---

## 一、开始前必看（版本前置与信息收集）

### 1. 与旧版 IPTV v1 的关系

- 当系统安装了 `luci-app-rtl9617c-iptv-v2` 且 `luci-app-rtl9617c-pon >= r32` 时，旧版 **PON / 光猫 → IPTV 与组播**（v1）菜单会**自动隐藏**，请勿再用旧版配置页面，以免 v1 / v2 两套配置互相覆盖。
- 自 **`2.1.0-r3`** 起，全部 4 款 HTTP/TCP 单播代理引擎（`rtl9617c-iptv-msd`、`rtp2httpd`、`msd_lite`、`udpxy`）均为默认硬依赖，装完即可在 LuCI 界面直接切换，无需手动补装包。

### 2. 配置前先抄下原光猫 IPTV 参数

进入原光猫后台（或查当地电信/联通/移动参数），准备好以下信息：

| 参数 | 常见说明 |
| :--- | :--- |
| **IPTV 上游 VLAN (`upstream_vid`)** | 例如上海/江苏/广东电信常见 `43` / `51` / `85`，联通常见 `3964` 等；若和上网共用同一 VLAN，填上网 VLAN |
| **独立组播 VLAN (`mcast_vid`)** | **极易漏填！** 很多地区鉴权/点播走一个 VLAN（如 `43`），直播组播流走另一个 VLAN（如 `45` / `4000` / `48`）；若单 VLAN 则留空 |
| **802.1p 优先级 (`upstream_pcp` / `mcast_pcp`)** | 常见为 `4` 或留空（仅当运营商 OLT 严格校验 CoS 优先级时填写） |
| **接入鉴权方式** | ① 纯组播无需鉴权（选静态 IP 即可）；② DHCP IPoE 鉴权（需要 Option 60、Option 61 或绑定原机顶盒 MAC）；③ PPPoE 独立 IPTV 账号 |

---

## 二、四种工作模式怎么选

```mermaid
flowchart TD
    Start["确定观看方式"] --> Q1{"只接原厂机顶盒，\n不需要手机/电视/Wi-Fi看？"}
    Q1 -- "是，机顶盒独占一根网线" --> M1["dedicated<br/>专用网口 L2 透传桥接"]
    Q1 -- "是，与上网共用一根网线<br/>(后端接网管交换机/副路由)" --> M2["single_line<br/>单线复用 L2 透传 (加下游 VLAN Tag)"]
    Q1 -- "否，想全屋 Wi-Fi/电视/手机/电脑看<br/>(或需要 FCC 秒切台 / 0-CPU PE M2U)" --> M3["l3_fusion<br/>L3 融合模式 (推荐主力)"]
```

| 模式 | 适用场景 | 核心特点 |
| :--- | :--- | :--- |
| **`off`（关闭）** | 暂不使用 IPTV | 清理 IPTV 托管接口/防火墙，并自动清除 OpenWrt 原厂占位 `omcproxy`（杜绝后台刷屏 MLD 警告） |
| **`dedicated`（专用网口桥接）** | 原厂机顶盒直插光猫指定 LAN 口（如 `lan4`） | 将所选 LAN 口从 `br-lan` 摘出，直接与 `pon0.<up_vid>`（及 `pon0.<mcast_vid>`）组成 `br-iptv` 硬件桥接；零改造、开机即用 |
| **`single_line`（单线复用桥接）** | 客厅只有一根网线，既要上网又要接原厂机顶盒 | LAN 口继续留在 `br-lan` 供上网，同时在该口上额外建立下游 `lanX.<down_vid>` 带 Tag 透传进 `br-iptv` |
| **`l3_fusion`（纯三层融合）** | 手机 / 平板 / 智能电视 / 电脑 / Wi-Fi 全屋看直播+回放（无需物理机顶盒口） | 光猫直接完成 IPTV L3 接入（独立路由表 `table 108`，绝不抢主宽带默认路由），支持有线组播（`omcproxy` + L3FE MCE 0% CPU）、HTTP 单播代理与 PE 0-CPU M2U |
| **`hybrid`（混合双栖：L2 透传 + L3 分发）** | **既要给指定网口透传原厂机顶盒，又要让 `br-lan` 全屋设备走 HTTP 转单播** | 在向导中**同时点选**「独立机顶盒口 / 单线复用」与「三层融合与 br-lan 转单播」即可启用：`br-iptv` 同时承载二层机顶盒桥接与路由器三层代理入口，同频道自动桥内双份分发互不抢流；机顶盒自行认证时建议路由器三层选静态哑 IP（如 `10.254.254.2/30`），且勿克隆机顶盒 MAC 到 `br-iptv` |

---

## 三、一步步配置实战

### 实战 1：原厂机顶盒直连（`dedicated` / `single_line`）

1. 打开 **IPTV v2 融合 → 总览与拓扑**：
   - 模式选 **`dedicated`（专用网口）** 或 **`single_line`（单线复用）**。
   - **上游 VLAN**：勾选「上游带 VLAN Tag」并填写 `upstream_vid`；若当地存在独立组播 VLAN，同时填写 `mcast_vid`。
   - **下游 LAN 口**：勾选接机顶盒的网口（`single_line` 模式还需填写下游 VLAN `downstream_vid`，与后端交换机/副路由保持一致）。
   - 保持开启 **IGMP Snooping** 与 **硬件组播加速 (`mcast_hw`)**。
2. 点击 **保存并应用**：
   - 若填写了独立组播 VLAN，系统会自动给 `pon0.<mcast_vid>` 施加 `isolate=1`、`learning=0`、`unicast_flood=0`，防止组播 VLAN 回环与单播泛洪。
   - 如机顶盒本身走桥接透传，认证和拨号仍由机顶盒自己完成，无需在光猫填账号。

---

### 实战 2：L3 融合全屋看电视（重点：DHCP Option 60 / 61 / 121 与 MAC 绑定）

进入 **IPTV v2 融合 → 总览与拓扑**，将模式设为 **`l3_fusion`**，按当地运营商类型选择 L3 协议：

#### 情况 A：只需看组播直播，运营商不校验 IP（最省心）
- **L3 协议** 选 **`静态 IP (static)`**，保持默认哑地址 `10.254.254.2/30`（网关留空）即可让 `omcproxy` / 单播代理向上游发 IGMP 加组包。
- 若有独立组播 VLAN（`mcast_vid`），填写 `mcast_vid`：
  - 三层双 VLAN 模式下 **IGMP/MLD 加组默认落在组播 VLAN**（与上游 querier 同口，避免超时断流），且组播 VLAN 会自动继承业务 VLAN 的 IPv4 地址（`/32` 主机地址，不干扰单播路由）与克隆 MAC（若已配置），一般无需手工填哑地址；
  - 仅在当地运营商明确要求「IGMP 加组走业务 VLAN、RTP 组播走组播 VLAN」时，再按需勾选高级选项 **IGMP/MLD 加组走业务 VLAN (`mcast_igmp_on_business`)**。

#### 情况 B：电信 / 联通 / 移动 IPoE DHCP 鉴权（需要 FCC 秒切台 / 回放 / 频道表）
- **L3 协议** 选 **`DHCP`**，按需配置以下关键项：
  1. **MAC 绑定（高频踩坑项！）**：
     - 很多省份 IPTV DHCP 强绑定原机顶盒 MAC —— 在 **克隆 MAC (`macaddr`)** 填入原机顶盒的 MAC 地址。
     - **Option 61 Client ID**：勾选 **克隆 MAC 作为 Client ID (`clientid_clone_mac`)**，系统会自动拼装 `01<12位MAC十六进制>` 发送；若原机顶盒抓包有特殊 Client ID，可直接粘贴到 `clientid` 字段。
     - **保护提示**：如果 IPTV 与宽带共用同一个上游 VLAN（`shared_wan_vlan`），系统会主动跳过克隆 MAC 并告警，防止把主宽带 MAC 改坏导致断网。
  2. **Option 60 厂商鉴权 (`auth_type`)**：
     - `none`：不发 Option 60。
     - `ascii`：直接填明文厂商字符串（如 `CTCIPTV` / `CTC`）。
     - `hex`：直接粘贴原光猫/机顶盒抓包得到的偶数位十六进制（例如 `435443...`）。
     - `auth`（智能鉴权模板引擎）：支持以下算法与占位符：
       - 算法：`plain`、`md5_pass`、`md5_user_pass`、`tlv_plain`、`tlv_md5`
       - 占位符：`{vendor}`、`{user}`、`{pass}`、`{md5_pass}`、`{md5_user_pass}`、`{md5_colon}`、`{mac}`、`{mac_raw}`、`{ts}`
  3. **Option 121 / 249 无类静态路由与路由隔离**：
     - 默认请求 `reqopts = 1 3 6 15 28 33 121 249`（如某些严格 BRAS 拒收多余 Option，可勾选 **严格请求列表 `strict_reqopts`** 关闭 `defaultreqopts`）。
     - 所有 IPTV 租约路由默认隔离在 **`table 108`**，**绝不写入主表默认路由，绝不污染 `/etc/resolv.conf`**，且自动注入 `unreachable default metric 65535 table 108` 防泄漏守卫（避免查找回退到主路由或 OpenClash/Mihomo TUN）。
     - 勾选 **同步非默认 Option 121 路由到主表 (`sync_opt121_main=1`)**：会自动将运营商下发的非默认内网段（FCC、回放、EPG 等网段）以 `metric 208` 同步至 `main` 表并对 `iptv` 防火墙区开启 `masq`，让局域网播放器无缝访问内网单播回放与 FCC 服务器。

#### 情况 C：独立 IPTV PPPoE 账号
- **L3 协议** 选 **`PPPoE`**，填入运营商提供的 IPTV 账号和密码（默认关闭 IPv6，自动配置 `iptv` 防火墙 NAT 与 `table 108` 路由隔离）。
- PPPoE IPTV 的 L3 接口为 `pppoe-iptv`。HTTP 单播代理中的 MSD 组播 / IGMP / FCC 单播接口默认会自动使用该接口，无需再手工绑定 `pon0.<VLAN>`；只有组播、IGMP、FCC 需要分别走不同接口时，才在 **HTTP 单播代理 → MSD 接口覆盖** 中单独选择。留空表示跟随总览页的 IPTV VLAN。

---

### 实战 3：HTTP 单播代理配置（Wi-Fi / 电视 / 手机流畅看 4K 的核心）

> **强烈建议**：Wi-Fi 环境下绝对不要直接播裸 UDP/RTP 组播（极易丢包马赛克并拖垮整网 Wi-Fi），请在 **IPTV v2 融合 → HTTP 单播代理** 开启单播转发！

#### 四大内置引擎怎么选（`2.1.0-r3` 已全量预装）

| 后端引擎 | 推荐场景 | 播放 URL 示例（假设路由 IP `192.168.1.1`，端口 `5140`） |
| :--- | :--- | :--- |
| **`rtl9617c_msd`（默认主力推荐）** | 追求零依赖、高并发稳播 4K + **FCC 秒切台** + **RTSP 回放** | `http://192.168.1.1:5140/rtp/239.x.x.x:5140` 或 `/udp/...` |
| **`rtp2httpd`** | 需要自带 **Web 网页播放器 (`/player`)**、状态页 (`/status`)、外部 M3U 自动改写与 Token 鉴权 | `http://192.168.1.1:5140/rtp/239.x.x.x:5140` |
| **`msd_lite`** | 极简轻量高速转发 | `http://192.168.1.1:5140/udp/239.x.x.x:5140`（**注意路径固定为 `/udp/`**） |
| **`udpxy`** | 兼容老播放器或习惯传统 `udpxy` 行为 | `http://192.168.1.1:5140/rtp/239.x.x.x:5140` 或 `/udp/...` |

#### 关键参数建议
- **仅绑定 LAN (`bind_lan_only`)**：**务必保持开启**，仅监听 `br-lan`，防止公网扫描蹭网。
- **缓冲与档位**：`rtl9617c_msd` 默认 `4k_stable`（4096 KB 环形缓冲 + 512 KB 188B MPEG-TS 同步预缓存 + 自动踢出慢客户端），切台快且多终端并发不互相拖卡。
- **FCC 秒切台**：需先通过 L3 DHCP/PPPoE 拿到运营商 IPTV 内网 IP，填入当地 `default_fcc` 地址并保持 `fcc_enabled=1`（系统已自动放行 `iptv` 防火墙区的 `40000-40100` FCC 回传端口）。

#### 频道节目源批量导入与局域网直连订阅（`v2.2.0+`）
在 **HTTP 单播代理 → 频道节目源管理与批量导入** 中，点击 **批量导入** 即可一次导入整套运营商频道表（上限 500 条组播频道）：
- **三种导入方式**：
  1. **上传本地文件**：支持 `.m3u` / `.m3u8` / DIYP·TVBox `.txt` / `.csv`（自动识别 UTF-8 与 Windows GBK/GB18030 防中文乱码）；
  2. **粘贴节目单文本**：直接粘贴 GitHub 或抓包节目单；
  3. **远程 URL 拉取**：填写 `http://` 或 `https://` 节目单地址由路由器直连拉取（15 秒超时，上限 1 MiB）。
- **M3U 扩展信息**：保留 `#EXTINF` 中的 `tvg-id`、`tvg-name`、`tvg-logo`（HTTP/HTTPS）和 `group-title`，预览与已保存频道会显示台标、EPG 信息和分组，M3U 导出及本机生成的 M3U 订阅也会保留这些字段。若没有 `group-title`，使用 `#EXTGRP` 或导入时指定的默认分组。
- **节目源兼容**：支持 DIYP `分组,#genre#`、`#` 多源自动挑组播、以及已带他人路由器 IP 的 `udpxy`/`msd`/`rtp2httpd` HTTP 代理地址（还原为组播地址并保留单频道 `?fcc=` 或 `/fcc/`）；非组播互联网单播源会被跳过并在预览面板统计。
- **三种合并策略**：**合并去重**（跳过已存在组播）、**合并更新**（覆盖匹配频道的名称、分组、FCC、台标和 EPG 字段）或 **清空替换**。给已导入的频道补齐扩展字段时，请重新导入原始 M3U 并选择 **合并更新**；前端自动按 20 KiB 分片提交，避免触发 OpenWrt `uhttpd` 64 KiB POST 上限。
- **局域网订阅与一键导出**：导入后即可在电视/手机播放器直接订阅 `http://<路由IP>:<端口>/playlist.m3u` 或 `/playlist.txt`（`rtl9617c-iptv-msd` 实时提供无需重启；`rtp2httpd` 未手动填外部 M3U 时也会自动关联已导入频道），亦可一键导出 HTTP `.m3u`、DIYP `.txt` 或原始组播 `.m3u`，并同步供 **PE 零 CPU M2U** 页面下拉选用。

---

### 实战 4：Taroko PE 0% ARM CPU 硬件 M2U 卸载（进阶零占用）

将指定常用频道的组播流由 L3FE CLS TCAM 直接送入 **Taroko PE0/PE1 协处理器**，在硬件内完成 1 对 N 组播转单播并直发终端，**ARM CPU 占用几乎为 0%**。

1. **前置条件检查**（进入 **IPTV v2 融合 → PE 零 CPU 硬件 M2U** 查看状态卡片）：
   - 上行必须处于 **`l3_fusion`** 模式；
   - 已安装并加载 **`rtl9617c-pe-offload >= v3.2.0`**（暴露 `/sys/kernel/rtl9617c_pe/peX/m2u_rule`）；
   - **不可与 Wi-Fi WFO (`pe-radio-{rx,tx}.bin`) 冲突**：若开启了双核 Wi-Fi 硬件卸载（PE0/PE1 均被 `rtl9617c-pe-radio` 占用），M2U 无法同时启用。
2. **启用步骤**：
   - 选择空闲 PE 核（默认 `PE1`），勾选 **自动下发 L3FE CLS 分类规则 (`auto_cls`)** 与 **自动运行 IGMP 成员保活守护 (`auto_joiner`)**。
   - 添加需要硬件直通的频道组播地址、端口及目标终端 IP/MAC 映射规则，保存并应用即可在页面看到 PE 硬件包计数与字节计数实时增长。

---

### 实战 5：与 `Multi-WAN 多宽带总控` 及 `OpenClash / Mihomo` 共存

1. **与 `luci-app-rtl9617c-multiwan` 共存**：
   - 两套插件路由表天然隔离：IPTV v2 用 `table 108`，Multi-WAN 用 `table 120–149`。
   - **不要在 Multi-WAN 里为同一个 IPTV VLAN 再建一套普通 DHCP/桥接接口**；如需在 Multi-WAN 拓扑视图中标记占位，请把该业务的模式设为 **`iptv_v2`（交接模式）**，由 IPTV v2 独家接管。
2. **与 OpenClash / Mihomo 等代理软件共存**：
   - IPTV v2 的 `udhcpc` 钩子（`/etc/udhcpc.user.d/50-rtl9617c-iptv-v2`）已内置 `unreachable default metric 65535 table 108` 防泄漏守卫并自动将 IPTV 接口 `rp_filter` 置 `0`。
   - 请在代理软件的绕过列表 / 规则中放行组播段 `224.0.0.0/4` 以及当地 IPTV 内网段（如 `10.0.0.0/8` 或 `cat /var/run/rtl9617c-iptv-v2/opt121.routes` 中显示的网段），避免回放与 FCC 请求被劫持进代理节点。

---

## 四、高频踩坑与排障指南

### 坑 1：DHCP 模式一直拿不到 IP

- **排查顺序**：
  1. 确认 **上游 VLAN ID** 是否正确（以及运营商是否要求去 Tag / 带 Tag）；
  2. 确认当地是否 **绑定原机顶盒 MAC**：填上原机顶盒 MAC 并勾选 `clientid_clone_mac`；
  3. 检查 **Option 60**（可先抓包机顶盒 DHCP Discover，直接把 Option 60 十六进制粘进 `hex` 模式，命中率最高）；
  4. 尝试勾选 **`strict_reqopts`**（部分省 BRAS 遇到 OpenWrt 默认带的额外 Option 会静默丢弃请求）。
- **命令行查看 DHCP 交互日志**：
  ```sh
  logread -e udhcpc | tail -n 30
  cat /var/run/rtl9617c-iptv-v2/lease.env 2>/dev/null
  cat /var/run/rtl9617c-iptv-v2/opt121.routes 2>/dev/null
  ```

---

### 坑 2：能拿到 IPTV IP，但播放器黑屏 / 播 5 秒就卡住

- **常见四大原因**：
  1. **漏填独立组播 VLAN (`mcast_vid`)**：很多地区鉴权拿 IP 在 VLAN A，直播组播流却在 VLAN B。
  2. **反向路径过滤 (`rp_filter`) 丢弃了组播源包**：检查以下值必须为 `0`：
     ```sh
     grep . /proc/sys/net/ipv4/conf/pon0*/rp_filter /proc/sys/net/ipv4/conf/all/rp_filter
     ```
  3. **多 Querier 冲突导致 5–10 秒断流**：L3 `omcproxy` 启用时，IPTV v2 会自动关闭 `br-lan` 自带的 `multicast_querier` 防止撞车；若局域网里还有其他副路由/交换机同时开启了 IGMP Querier，请只保留光猫这一台。
  4. **用 Wi-Fi 直接播裸组播**：请改用「HTTP 单播代理」地址播放。

---

### 坑 3：打开单播代理后无法播放或提示 404

- 检查播放 URL 路径前缀是否与所选后端一致：
  - **`msd_lite`** 必须使用 `/udp/<ip>:<port>`；
  - **`rtl9617c_msd` / `rtp2httpd` / `udpxy`** 按源流协议使用 `/rtp/<ip>:<port>` 或 `/udp/<ip>:<port>`。
- 确认选中的代理进程正在运行且未因端口冲突启动失败：
  ```sh
  pgrep -af "iptv-msd|rtp2httpd|msd_lite|udpxy|omcproxy"
  cat /var/run/rtl9617c-iptv-msd/status.json 2>/dev/null
  ```

---

### 坑 4：系统日志不断刷 `omcproxy` 125 秒 MLD 告警

- **原因**：OpenWrt 原厂 `omcproxy` 默认自带匿名的 `wan` / `wan6 -> lan` 占位配置，在 PPPoE 拨号环境下会反复触发 MLD 源地址告警。
- **处理**：`luci-app-rtl9617c-iptv-v2 >= 2.1.0-r2` 在安装与应用时已自动清除原厂 `wan/wan6` 占位段并在 `off` 模式下停用空闲 `omcproxy`；在界面点一次 **保存并应用** 即可清净。

---

### 坑 5：PE 零 CPU 硬件 M2U 无法开启或无计数

- 确认没有开启 Wi-Fi WFO 占用 PE 核心：
  ```sh
  ls -d /sys/devices/platform/rtl9617c-pe-radio.* 2>/dev/null
  cat /sys/kernel/rtl9617c_pe/pe1/state /sys/kernel/rtl9617c_pe/pe1/mode 2>/dev/null
  cat /sys/kernel/rtl9617c_pe/pe1/m2u_rule 2>/dev/null
  ```
- 若 `m2u_rule` 节点不存在，需升级 `rtl9617c-pe-offload` 至 `v3.2.0+`。

---

## 五、一线排障速查命令清单

```sh
echo "=== 1. UCI ===" && uci show rtl9617c_iptv_v2
echo "=== 2. LEASE & OPT121 ===" && cat /var/run/rtl9617c-iptv-v2/lease.env /var/run/rtl9617c-iptv-v2/opt121.routes 2>/dev/null
echo "=== 3. TABLE 108 ===" && ip -4 route show table 108
echo "=== 4. MCAST HW ===" && cat /sys/module/rtl9617c_ni/parameters/mcast_hw 2>/dev/null
echo "=== 5. DAEMONS ===" && pgrep -af "iptv-msd|rtp2httpd|msd_lite|udpxy|omcproxy|m2u-joiner"
echo "=== 6. MSD STATUS ===" && cat /var/run/rtl9617c-iptv-msd/status.json 2>/dev/null
```
