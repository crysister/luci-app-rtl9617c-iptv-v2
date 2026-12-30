# luci-app-rtl9617c-iptv-v2

English | [简体中文](README.md)

Next-generation **IPTV v2 Fusion Control Center** for Realtek RTL9617C (Taurus), maintained as a standalone submodule of [crysister/rtl9617c-packages](https://github.com/crysister/rtl9617c-packages).

## Highlights

- **Unified L2/L3 Topology & Carrier Auth**: Supports L2 bridging, L3 hardware multicast routing (`omcproxy` + L3FE MCE), and Telecom/Unicom DHCP Option 60/61/121 auth with isolated routing tables; automatically prunes stock `wan/wan6` `omcproxy` placeholders and stops idle proxy instances.
- **Bundled HTTP/TCP Unicast Proxy Suite (`rtl9617c-iptv-msd` / `rtp2httpd` / `msd_lite` / `udpxy`)**: Ships the zero-dependency C11 `rtl9617c-iptv-msd` core (shared power-of-2 ring buffer, 188-byte MPEG-TS sync precache, slow-client guard, Telecom/Unicom/Huawei/ZTE FCC fast channel switching, and RTSP TCP-interleaved replay) alongside pre-installed `rtp2httpd`, `msd_lite`, and `udpxy` selectable directly from LuCI.
- **PPPoE IPTV Interface Auto-Adaptation**: In pure L3 PPPoE mode, MSD multicast/IGMP/FCC unicast default to `pppoe-iptv` instead of `pon0.<VLAN>`, with per-interface LuCI overrides when the three paths need different devices.
- **Taroko PE 0% ARM CPU Hardware M2U Offload (`rtl9617c-iptv-m2u-joiner` + `rtl9617c-pe-offload`)**: Lightweight IGMPv2/v3 membership keeper maintains upstream OLT group joins while L3FE CLS TCAM redirects UDP/RTP payloads straight to Taroko PE0/PE1 for 1-to-N hardware multicast-to-unicast replication.
- **3-Tab LuCI Cockpit & Batch Channel Management**: Overview & Topology, HTTP Unicast Proxy (with batch import for M3U/M3U8, DIYP TXT, CSV & proxied udpxy URLs via file upload with UTF-8/GBK detection, paste, or remote URL fetch, category search/bulk clear, and live LAN `/playlist.m3u` & `/playlist.txt` subscription), and PE 0-CPU M2U with full `zh_Hans` localization and light/dark theme support.

## Documentation

- 📘 **[Setup & Troubleshooting Guide (中文)](docs/SETUP_GUIDE.md)** — Covers L2/L3 topology selection, DHCP Option 60/61/121 & MAC cloning, all four HTTP unicast proxy backends, Taroko PE 0-CPU M2U, and real-world pitfalls.

## Packages

| Package | Description |
| :--- | :--- |
| `luci-app-rtl9617c-iptv-v2` | LuCI web interface, ucode orchestration, and rpcd backend |
| `luci-i18n-rtl9617c-iptv-v2-zh-cn` | Simplified Chinese translation |
| `rtl9617c-iptv-msd` | Zero-dependency C11 Multicast/FCC/RTSP to HTTP Unicast Hub |
| `rtl9617c-iptv-m2u-joiner` | RTL9617C PE 0-CPU hardware M2U IGMP membership keeper |

## License

GPL-2.0-or-later (see [LICENSE](LICENSE)).
