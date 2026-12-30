#!/usr/bin/ucode
// SPDX-License-Identifier: GPL-2.0-or-later
'use strict';

import * as iptv from 'rtl9617c.iptv_v2';

let passed = 0, failed = 0;

function assert_eq(name, actual, expected) {
	if (actual === expected) {
		passed++;
	} else {
		failed++;
		warn(`FAIL [${name}]: expected ${sprintf('%J', expected)}, got ${sprintf('%J', actual)}\n`);
	}
}

function assert_true(name, cond) {
	if (cond) {
		passed++;
	} else {
		failed++;
		warn(`FAIL [${name}]: condition false\n`);
	}
}

/* 1. VLAN / PCP / IP / Port / MAC / URL validators */
assert_eq('vid_valid_1', iptv.valid_vid('43'), 43);
assert_eq('vid_valid_max', iptv.valid_vid(4094), 4094);
assert_eq('vid_zero_bad', iptv.valid_vid(0), null);
assert_eq('vid_high_bad', iptv.valid_vid(4095), null);
assert_eq('vid_alpha_bad', iptv.valid_vid('43a'), null);

assert_eq('pcp_empty', iptv.valid_pcp(''), '');
assert_eq('pcp_4', iptv.valid_pcp('4'), '4');
assert_eq('pcp_8_bad', iptv.valid_pcp('8'), null);

assert_true('mcast_ip_ok', iptv.valid_mcast_ipv4('239.45.3.209'));
assert_true('mcast_ip_224', iptv.valid_mcast_ipv4('224.0.1.1'));
assert_true('mcast_ip_unicast_bad', !iptv.valid_mcast_ipv4('192.168.1.50'));
assert_true('mcast_ip_leading_zero_bad', !iptv.valid_mcast_ipv4('239.045.3.1'));

assert_true('unicast_ok', iptv.valid_unicast_ipv4('192.168.1.50'));
assert_true('unicast_mcast_bad', !iptv.valid_unicast_ipv4('239.1.1.1'));
assert_true('unicast_bcast_bad', !iptv.valid_unicast_ipv4('255.255.255.255'));
assert_true('unicast_zero_bad', !iptv.valid_unicast_ipv4('0.0.0.0'));

assert_true('cidr_ok', iptv.valid_ipv4_cidr('10.254.254.2/30'));
assert_true('cidr_bad_plen', !iptv.valid_ipv4_cidr('10.254.254.2/33'));
assert_true('cidr_bad_no_mask', !iptv.valid_ipv4_cidr('10.254.254.2'));

assert_eq('port_ok', iptv.valid_port('5140', false), 5140);
assert_eq('port_zero_disallow', iptv.valid_port('0', false), null);
assert_eq('port_zero_allow', iptv.valid_port('0', true), 0);
assert_eq('port_range_ok', iptv.valid_port_range('40000-40100'), '40000-40100');
assert_eq('port_range_inverted_bad', iptv.valid_port_range('40100-40000'), null);
assert_eq('port_range_priv_bad', iptv.valid_port_range('80-90'), null);

assert_eq('mac_norm', iptv.valid_mac('AA:BB:CC:DD:EE:FF'), 'aa:bb:cc:dd:ee:ff');
assert_eq('mac_zero_bad', iptv.valid_mac('00:00:00:00:00:00'), null);
assert_eq('mac_short_bad', iptv.valid_mac('aa:bb:cc'), null);

assert_eq('token_ok', iptv.valid_token('my_Token-1.2'), 'my_Token-1.2');
assert_eq('token_bad_shell', iptv.valid_token('abc;rm -rf /'), null);
assert_eq('ifname_empty', iptv.valid_ifname(''), '');
assert_eq('ifname_auto', iptv.valid_ifname('auto'), '');
assert_eq('ifname_ok', iptv.valid_ifname('pppoe-iptv'), 'pppoe-iptv');
assert_eq('ifname_vlan', iptv.valid_ifname('pon0.45'), 'pon0.45');
assert_eq('ifname_bad', iptv.valid_ifname('bad name'), null);
assert_eq('ifname_too_long', iptv.valid_ifname('abcdefghijklmnop'), null);
assert_eq('path_ok', iptv.valid_http_path('/player', '/player'), '/player');
assert_eq('path_bad', iptv.valid_http_path('player', '/player'), null);
assert_eq('m3u_http_ok', iptv.valid_m3u_url('https://example.com/iptv.m3u'), 'https://example.com/iptv.m3u');
assert_eq('m3u_file_ok', iptv.valid_m3u_url('file:///etc/iptv.m3u'), 'file:///etc/iptv.m3u');
assert_eq('m3u_bad_scheme', iptv.valid_m3u_url('javascript:alert(1)'), null);

/* 2. M2U rule validation + command builders */
let vr = iptv.validate_m2u_rule({
	name: 'CCTV-4K',
	group_ip: '239.45.3.209',
	group_port: 5140,
	dst_ip: '192.168.1.50',
	dst_port: 6140,
	dst_mac: 'AA:BB:CC:DD:EE:01',
	out_ldpid: 1,
	strip_rtp: true,
	vid: 51,
	out_vid: 0
}, '10:20:30:40:50:60');
assert_true('m2u_rule_ok', vr.ok);
assert_eq('m2u_cmd', iptv.build_m2u_cmd(3, vr.rule),
	'add 3 239.45.3.209 5140 192.168.1.50 6140 aa:bb:cc:dd:ee:01 10:20:30:40:50:60 1 1 51 0');
assert_eq('cls_cmd_with_vid', iptv.build_cls_cmd(80, '239.45.3.209', 5140, 51, 1),
	'add profile=wan slot=80 pri=14 rslt=1 dst=239.45.3.209/32 proto=udp dport=5140 mc=1 vid=51 action=redirect ldpid=pe1 deepq=0');
assert_eq('cls_cmd_no_vid_pe0', iptv.build_cls_cmd(81, '239.45.3.209', 5140, 0, 0),
	'add profile=wan slot=81 pri=14 rslt=1 dst=239.45.3.209/32 proto=udp dport=5140 mc=1 action=redirect ldpid=pe0 deepq=0');

let vr_bad = iptv.validate_m2u_rule({
	group_ip: '192.168.1.1',
	group_port: 5140,
	dst_ip: '192.168.1.50',
	dst_mac: 'aa:bb:cc:dd:ee:01'
}, '10:20:30:40:50:60');
assert_true('m2u_reject_non_mcast_group', !vr_bad.ok);

/* 3. Sysfs / debugfs telemetry parsers */
let m2u_parsed = iptv.parse_m2u_rules_raw(
	'rule[0] group=239.45.3.209:5140 dst=192.168.1.50:5140 dmac=aa:bb:cc:dd:ee:01 smac=10:20:30:40:50:60 ldpid=1 strip_rtp=1 vid=51 out_vid=0 pkts=12345 bytes=16246020 drops=0\n'
);
assert_eq('parse_m2u_len', length(m2u_parsed), 1);
assert_eq('parse_m2u_pkts', m2u_parsed[0].packets, 12345);
assert_eq('parse_m2u_bytes', m2u_parsed[0].bytes, 16246020);
assert_eq('parse_m2u_strip', m2u_parsed[0].strip_rtp, true);

let cls_parsed = iptv.parse_cls_raw(
	'wan_rows=2/112 lan_rows=0/112 reserved_tunnel_rows=0..15,128..143\n' +
	'rule profile=wan slot=80 hw_row=96 type=v4 pri=14 rslt=1 dst=239.45.3.209/32 proto=17 dport=5140-5140 vid=51 action=redirect ldpid=21 deepq=0 continue=0\n' +
	'rule profile=wan slot=111 hw_row=127 type=v4 pri=1 rslt=1 dst=224.0.0.0/4 action=drop\n'
);
assert_eq('parse_cls_wan_used', cls_parsed.summary.wan_used, 2);
assert_eq('parse_cls_rules_cnt', length(cls_parsed.rules), 2);
assert_eq('parse_cls_slot0', cls_parsed.rules[0].slot, 80);
assert_eq('parse_cls_ldpid0', cls_parsed.rules[0].ldpid, '21');

let hw_parsed = iptv.parse_mcast_hw_raw(
	'ready=1 last: init\n' +
	'mce_hw: in=4000 out=8000 zero_drop=0 err=0x00000000 ctl=0x0\n' +
	'port_map: lan1=0 lan2=1 lan3=2 lan4=3\n' +
	'group 239.45.3.209 vid=51 mcgid=12 mce=4 host=0 non_hw=0 ports=lan1,lan2\n'
);
assert_true('parse_hw_ready', hw_parsed.mce_ready);
assert_eq('parse_hw_out', hw_parsed.mce_out, 8000);
assert_eq('parse_hw_portmap_lan2', hw_parsed.port_map.lan2, 1);
assert_eq('parse_hw_mdb_cnt', length(hw_parsed.mdb_groups), 1);

/* 4. Neighbor / ARP / FDB LDPID resolution */
let arp_raw =
	'IP address       HW type     Flags       HW address            Mask     Device\n' +
	'192.168.1.50     0x1         0x2         aa:bb:cc:dd:ee:01     *        br-lan\n' +
	'192.168.1.51     0x1         0x2         aa:bb:cc:dd:ee:02     *        br-lan\n' +
	'192.168.1.99     0x1         0x0         00:00:00:00:00:00     *        br-lan\n';
let leases_raw = '1799999999 aa:bb:cc:dd:ee:01 192.168.1.50 AppleTV-Living *\n';
let fdb_raw =
	'aa:bb:cc:dd:ee:01 dev lan2 master br-lan\n' +
	'aa:bb:cc:dd:ee:02 dev phy0-ap0 master br-lan\n';
let nbs = iptv.parse_neighbors_raw(arp_raw, leases_raw, fdb_raw, { lan1: 0, lan2: 1, lan3: 2, lan4: 3 });
assert_eq('nb_count', length(nbs), 2);
assert_eq('nb0_host', nbs[0].hostname, 'AppleTV-Living');
assert_eq('nb0_ldpid_wired', nbs[0].ldpid, 1);
assert_eq('nb1_ldpid_wifi_l3fe', nbs[1].ldpid, 25);

/* 4b. BusyBox brctl showmacs fallback when ip-bridge is absent */
let brctl_raw =
	'port no\tmac addr\t\tis local?\tageing timer\n' +
	'  2\t60:cf:84:8a:45:87\tno\t\t   0.01\n' +
	'  1\t70:37:8e:3f:6d:b0\tyes\t\t   0.00\n';
let arp_b =
	'IP address       HW type     Flags       HW address            Mask     Device\n' +
	'192.168.1.121    0x1         0x2         60:cf:84:8a:45:87     *        br-lan\n';
let nbs_b = iptv.parse_neighbors_raw(arp_b, '', '', {}, brctl_raw, { '1': 'lan1', '2': 'lan2' });
assert_eq('nb_brctl_port', nbs_b[0].port, 'lan2');
assert_eq('nb_brctl_ldpid', nbs_b[0].ldpid, 1);

/* 5. Proxy URL builder & M3U generator */
assert_eq('url_r2h_tok',
	iptv.build_proxy_url('192.168.2.254', 5140, 'rtp', '239.45.3.209', 5140, 'rtp2httpd', 'secret99'),
	'http://192.168.2.254:5140/rtp/239.45.3.209:5140?r2h-token=secret99');
assert_eq('url_rtl_msd_fcc_tok',
	iptv.build_proxy_url('192.168.2.254', 5140, 'rtp', '239.45.3.209', 5140, 'rtl9617c_msd', 'tok88', '10.1.2.3:8027'),
	'http://192.168.2.254:5140/rtp/239.45.3.209:5140?fcc=10.1.2.3:8027&token=tok88');
assert_eq('url_msd',
	iptv.build_proxy_url('192.168.2.254', 7088, 'rtp', '239.45.3.209', 5140, 'msd_lite', 'ignored'),
	'http://192.168.2.254:7088/udp/239.45.3.209:5140');

let m3u_http = iptv.generate_m3u([
	{ name: 'CCTV-1 4K', category: '4K', proto: 'rtp', group_ip: '239.45.3.209', group_port: 5140 }
], { mode: 'http', host: '192.168.2.254', port: 5140, backend: 'rtl9617c_msd', token: 'abc', default_fcc: '10.1.2.3:8027' });
assert_true('m3u_has_header', index(m3u_http, '#EXTM3U\n') == 0);
assert_true('m3u_has_fcc_tok_url', index(m3u_http, 'http://192.168.2.254:5140/rtp/239.45.3.209:5140?fcc=10.1.2.3:8027&token=abc') > 0);

let m3u_mc = iptv.generate_m3u([
	{ name: 'CCTV-1 4K', category: '4K', proto: 'rtp', group_ip: '239.45.3.209', group_port: 5140 }
], { mode: 'mcast' });
assert_true('m3u_mcast_url', index(m3u_mc, 'rtp://239.45.3.209:5140') > 0);

/* 6. RFC 1321 MD5, Option 60 / 61 / 121 & MSD status telemetry */
assert_eq('md5_empty', iptv.md5_hex(''), 'd41d8cd98f00b204e9800998ecf8427e');
assert_eq('md5_a', iptv.md5_hex('a'), '0cc175b9c0f1b6a831c399e269772661');
assert_eq('md5_abc', iptv.md5_hex('abc'), '900150983cd24fb0d6963f7d28e17f72');
assert_eq('md5_msg_digest', iptv.md5_hex('message digest'), 'f96b697d7cb7938d525a2f31aaf161d0');
assert_eq('md5_test1234', iptv.md5_hex('test1234'), '16d7a4fca7442dda3ad93c9a726597e4');

assert_eq('ascii_hex', iptv.ascii_to_hex('CTC'), '435443');
assert_eq('norm_hex_0x3c', iptv.normalize_hex('0x3c:43:54:43'), '435443');
assert_eq('norm_hex_60', iptv.normalize_hex('60:435443'), '435443');
assert_eq('norm_hex_odd_bad', iptv.normalize_hex('435'), null);
assert_eq('norm_hex_char_bad', iptv.normalize_hex('43zz'), null);

assert_eq('reqopts_ok', iptv.valid_reqopts('1, 3, 6 121 249 121'), '1 3 6 121 249');
assert_eq('reqopts_bad_range', iptv.valid_reqopts('1 255'), null);
assert_eq('reqopts_bad_text', iptv.valid_reqopts('1 foo'), null);

assert_eq('ip_port_ok', iptv.valid_ip_port('10.1.2.3:8027'), '10.1.2.3:8027');
assert_eq('ip_port_empty', iptv.valid_ip_port(''), '');
assert_eq('ip_port_bad_mcast', iptv.valid_ip_port('239.1.1.1:8027'), null);
assert_eq('ip_port_bad_port', iptv.valid_ip_port('10.1.2.3:70000'), null);

let o_none = iptv.build_option60_hex({ auth_type: 'none' }, 'aa:bb:cc:dd:ee:ff');
assert_true('opt60_none_ok', o_none.ok && o_none.hex == '');

let o_ascii = iptv.build_option60_hex({ auth_type: 'ascii', l3_vendorid: 'CTCIPTV' }, 'aa:bb:cc:dd:ee:ff');
assert_true('opt60_ascii_ok', o_ascii.ok && o_ascii.hex == '43544349505456');

let o_hex = iptv.build_option60_hex({ auth_type: 'hex', opt60_hex: '0x3c:435443' }, 'aa:bb:cc:dd:ee:ff');
assert_true('opt60_hex_ok', o_hex.ok && o_hex.hex == '435443');

let o_hex_bad = iptv.build_option60_hex({ auth_type: 'hex', opt60_hex: 'nothex' }, 'aa:bb:cc:dd:ee:ff');
assert_true('opt60_hex_bad', !o_hex_bad.ok);

let o_plain = iptv.build_option60_hex({
	auth_type: 'auth', auth_algo: 'plain', auth_vendor: 'CTCIPTV',
	auth_user: 'u1', auth_pass: 'p1', auth_template: '{vendor}|{user}|{pass}|{mac_raw}|{ts}'
}, 'AA:BB:CC:DD:EE:FF', 1700000000);
assert_true('opt60_plain_ok', o_plain.ok && o_plain.text == 'CTCIPTV|u1|p1|aabbccddeeff|1700000000');
assert_eq('opt60_plain_hex', o_plain.hex, iptv.ascii_to_hex('CTCIPTV|u1|p1|aabbccddeeff|1700000000'));

let o_md5p = iptv.build_option60_hex({
	auth_type: 'auth', auth_algo: 'md5_pass', auth_vendor: 'CU',
	auth_user: 'test', auth_pass: 'abc', auth_template: '{vendor}|{user}|{pass}'
}, 'aa:bb:cc:dd:ee:ff');
assert_eq('opt60_md5p_text', o_md5p.text, 'CU|test|900150983cd24fb0d6963f7d28e17f72');

let o_tlv_plain = iptv.build_option60_hex({
	auth_type: 'auth', auth_algo: 'tlv_plain', auth_vendor: 'CTC',
	auth_user: 'u1', auth_pass: 'p1'
}, 'aa:bb:cc:dd:ee:ff');
assert_eq('opt60_tlv_plain', o_tlv_plain.hex, '4354430102753102027031');

let o_tlv_md5 = iptv.build_option60_hex({
	auth_type: 'auth', auth_algo: 'tlv_md5', auth_vendor: 'CTCIPTV',
	auth_user: 'test', auth_pass: '1234'
}, 'aa:bb:cc:dd:ee:ff');
assert_eq('opt60_tlv_md5', o_tlv_md5.hex, '43544349505456010474657374021016d7a4fca7442dda3ad93c9a726597e4');

assert_eq('cid_mac_clone', iptv.build_clientid_hex('', true, 'AA:BB:CC:DD:EE:FF'), '01aabbccddeeff');
assert_eq('cid_explicit_hex', iptv.build_clientid_hex('01:11:22:33', true, 'aa:bb:cc:dd:ee:ff'), '01112233');
assert_eq('cid_ascii_fallback', iptv.build_clientid_hex('STB01', false, ''), '5354423031');

let lparse = iptv.parse_lease_and_opt121_raw(
	'action=bound\nip=10.20.30.40\nsubnet=255.255.255.0\nrouter=10.20.30.1\nip4table=108\nopt121_count=2\n',
	'10.100.0.0/16 10.20.30.1\n182.138.0.0/16 10.20.30.1\n'
);
assert_eq('lease_ip', lparse.lease.ip, '10.20.30.40');
assert_eq('lease_opt121_len', length(lparse.routes), 2);
assert_eq('lease_opt121_r0', lparse.routes[0].dest, '10.100.0.0/16');

let msd_st = iptv.parse_msd_status_raw('{"running":true,"pid":4321,"active_channels":1,"total_kbps":15200,"channels":[{"group":"239.45.3.209:5140","mode":"fcc_burst","clients":2,"kbps":15200,"bytes":1048576}],"clients":[]}');
assert_true('msd_st_ok', msd_st && msd_st.running === true && msd_st.total_kbps === 15200);
assert_eq('msd_st_ch0_mode', msd_st.channels[0].mode, 'fcc_burst');
assert_eq('msd_st_invalid', iptv.parse_msd_status_raw('{bad json'), null);

/* 7. Stock omcproxy placeholder detection & pruning */
assert_true('omc_stock_wan', iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg014d9f', scope: 'global', uplink: 'wan', downlink: ['lan']
}));
assert_true('omc_stock_wan6', iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg024d9f', scope: 'global', uplink: 'wan6', downlink: 'lan'
}));
assert_true('omc_keep_named', !iptv.is_stock_omcproxy_section({
	'.anonymous': false, '.name': 'iptv_proxy', scope: 'global', uplink: 'wan', downlink: ['lan']
}));
assert_true('omc_keep_custom_scope', !iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg034d9f', scope: 'organization', uplink: 'wan', downlink: ['lan']
}));
assert_true('omc_keep_custom_opt', !iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg044d9f', scope: 'global', uplink: 'wan', downlink: ['lan'], fast_leave: '1'
}));
assert_true('omc_keep_multi_dl', !iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg054d9f', scope: 'global', uplink: 'wan', downlink: ['lan', 'guest']
}));
assert_true('omc_keep_iptv_uplink', !iptv.is_stock_omcproxy_section({
	'.anonymous': true, '.name': 'cfg064d9f', scope: 'global', uplink: 'iptv', downlink: ['lan']
}));

function make_mock_uci(sections) {
	let deleted = [];
	return {
		deleted: deleted,
		foreach: function(pkg, stype, cb) {
			if (pkg == 'omcproxy' && stype == 'proxy')
				for (let s in sections)
					cb(s);
		},
		delete: function(pkg, sname) {
			if (pkg == 'omcproxy')
				push(deleted, sname);
		}
	};
}

let mock_stock_only = make_mock_uci([
	{ '.anonymous': true, '.name': 'cfg01', scope: 'global', uplink: 'wan', downlink: ['lan'] },
	{ '.anonymous': true, '.name': 'cfg02', scope: 'global', uplink: 'wan6', downlink: ['lan'] }
]);
let pr_stock = iptv.prune_stock_omcproxy(mock_stock_only);
assert_eq('omc_prune_stock_removed', pr_stock.removed, 2);
assert_eq('omc_prune_stock_remaining', pr_stock.remaining, 0);
assert_eq('omc_prune_stock_deleted_len', length(mock_stock_only.deleted), 2);

let mock_mixed = make_mock_uci([
	{ '.anonymous': true, '.name': 'cfg01', scope: 'global', uplink: 'wan', downlink: ['lan'] },
	{ '.anonymous': false, '.name': 'iptv_proxy', scope: 'organization', uplink: 'iptv', downlink: ['lan'] },
	{ '.anonymous': true, '.name': 'cfg03', scope: 'global', uplink: 'wan', downlink: ['lan'], query_interval: '30' }
]);
let pr_mixed = iptv.prune_stock_omcproxy(mock_mixed);
assert_eq('omc_prune_mixed_removed', pr_mixed.removed, 1);
assert_eq('omc_prune_mixed_remaining', pr_mixed.remaining, 2);
assert_eq('omc_prune_mixed_deleted_0', mock_mixed.deleted[0], 'cfg01');

/* 8. Multicast URL parser, playlist parser (M3U / DIYP TXT / CSV / udpxy), TXT exporter & batch import */
let u_rtp = iptv.parse_mcast_source_url('rtp://239.45.3.209:5140?fcc=10.1.2.3:8027$Telecom');
assert_true('src_rtp_fcc', u_rtp && u_rtp.proto == 'rtp' && u_rtp.group_ip == '239.45.3.209' && u_rtp.group_port == 5140 && u_rtp.fcc == '10.1.2.3:8027');

let u_udpat = iptv.parse_mcast_source_url('udp://@239.10.0.1:8000');
assert_true('src_udp_at', u_udpat && u_udpat.proto == 'udp' && u_udpat.group_ip == '239.10.0.1' && u_udpat.group_port == 8000);

let u_igmp = iptv.parse_mcast_source_url('igmp://239.93.0.184:5140');
assert_true('src_igmp', u_igmp && u_igmp.proto == 'rtp' && u_igmp.group_ip == '239.93.0.184' && u_igmp.group_port == 5140);

let u_udpxy = iptv.parse_mcast_source_url('http://192.168.1.1:4022/udpxy/rtp/239.45.3.210:5140?fcc=10.2.3.4%3A8027&token=xyz');
assert_true('src_udpxy', u_udpxy && u_udpxy.proto == 'rtp' && u_udpxy.group_ip == '239.45.3.210' && u_udpxy.group_port == 5140 && u_udpxy.fcc == '10.2.3.4:8027');

let u_fcc_path = iptv.parse_mcast_source_url('http://192.168.1.1:5140/fcc/10.5.6.7:8027/239.45.3.211:5140');
assert_true('src_fcc_path', u_fcc_path && u_fcc_path.proto == 'rtp' && u_fcc_path.group_ip == '239.45.3.211' && u_fcc_path.fcc == '10.5.6.7:8027');

let u_bare = iptv.parse_mcast_source_url('239.45.3.212:5140');
assert_true('src_bare', u_bare && u_bare.proto == 'rtp' && u_bare.group_ip == '239.45.3.212' && u_bare.group_port == 5140);

assert_eq('src_unicast_reject', iptv.parse_mcast_source_url('http://192.168.1.1:5140/rtp/192.168.1.50:5140'), null);
assert_eq('src_hls_reject', iptv.parse_mcast_source_url('https://example.com/live/cctv1.m3u8'), null);
assert_eq('src_rtsp_reject', iptv.parse_mcast_source_url('rtsp://10.1.2.3:554/ch1'), null);

let m3u_sample =
	'\xef\xbb\xbf#EXTM3U\r\n' +
	'#EXTINF:-1 tvg-name="CCTV1" tvg-logo="https://img.example.com/cctv1.png" group-title="央视,超清",CCTV-1 综合\r\n' +
	'rtp://239.45.3.209:5140?fcc=10.1.2.3:8027\r\n' +
	'#EXTINF:-1,CCTV-5 体育\r\n' +
	'#EXTGRP:体育频道\r\n' +
	'http://192.168.100.1:4022/udp/239.45.3.210:5140\r\n' +
	'#EXTINF:-1 group-title="网络",网络单播台\r\n' +
	'https://example.com/live.m3u8\r\n' +
	'#EXTINF:-1 group-title="央视",CCTV-1 重复\r\n' +
	'rtp://239.45.3.209:5140\r\n';
let pm = iptv.parse_playlist_text(m3u_sample, { default_category: '默认' });
assert_eq('pm_format', pm.format, 'm3u');
assert_eq('pm_count', pm.parsed_count, 2);
assert_eq('pm_ch0_name', pm.channels[0].name, 'CCTV-1 综合');
assert_eq('pm_ch0_cat', pm.channels[0].category, '央视,超清');
assert_eq('pm_ch0_fcc', pm.channels[0].fcc, '10.1.2.3:8027');
assert_eq('pm_ch0_logo', pm.channels[0].logo, 'https://img.example.com/cctv1.png');
assert_eq('pm_ch0_tvg', pm.channels[0].tvg_name, 'CCTV1');
assert_eq('pm_ch1_cat_extgrp', pm.channels[1].category, '体育频道');
assert_eq('pm_ch1_proto', pm.channels[1].proto, 'udp');
assert_eq('pm_skip_non_mcast', pm.skipped_non_mcast, 1);
assert_eq('pm_dups', pm.duplicates_in_input, 1);

let cctv_sample = '#EXTM3U\n' +
	'#EXTINF:-1 tvg-id="1" tvg-name="CCTV1" tvg-logo="http://epg.51zmt.top:8000/tb1/CCTV/CCTV1.png" group-title="央视",CCTV1-HD\n' +
	'http://192.168.99.1:7777/rtp/239.254.96.96:8550\n' +
	'#EXTINF:-1 TVG-ID = "02" tvg-name="CCTV2" tvg-logo="http://epg.51zmt.top:8000/tb1/CCTV/CCTV2.png" group-title="央视,高清",CCTV2-HD,备用\n' +
	'http://192.168.99.1:7777/rtp/239.69.1.102:10250\n';
let cctv = iptv.parse_playlist_text(cctv_sample);
assert_eq('cctv_count', cctv.parsed_count, 2);
assert_eq('cctv_first_group', cctv.channels[0].category, '央视');
assert_eq('cctv_first_ip', cctv.channels[0].group_ip, '239.254.96.96');
assert_eq('cctv_second_id', cctv.channels[1].tvg_id, '02');
assert_eq('cctv_second_title', cctv.channels[1].name, 'CCTV2-HD,备用');
assert_eq('cctv_second_group', cctv.channels[1].category, '央视,高清');

let txt_sample =
	'央视,#genre#\n' +
	'CCTV-1,https://unicast.example.com/1.m3u8#rtp://239.1.1.1:5140$电信组播\n' +
	'卫视，#genre#\n' +
	'湖南卫视，udp://@239.1.1.2:5140\n' +
	'纯单播台,http://example.com/2.m3u8\n' +
	'bad line without url\n';
let pt = iptv.parse_playlist_text(txt_sample, { default_category: 'IPTV' });
assert_eq('pt_format', pt.format, 'txt');
assert_eq('pt_count', pt.parsed_count, 2);
assert_eq('pt_ch0_cat', pt.channels[0].category, '央视');
assert_eq('pt_ch0_ip', pt.channels[0].group_ip, '239.1.1.1');
assert_eq('pt_ch1_cat_fullwidth', pt.channels[1].category, '卫视');
assert_eq('pt_ch1_name_fullwidth', pt.channels[1].name, '湖南卫视');
assert_eq('pt_skip_non_mcast', pt.skipped_non_mcast, 1);
assert_eq('pt_skip_invalid', pt.skipped_invalid, 1);

let csv_sample =
	'name,category,proto,group_ip,group_port,fcc\n' +
	'CCTV-4K,4K,rtp,239.45.3.220,5140,10.9.9.9:8027\n' +
	'广东卫视,卫视,udp://239.45.3.221:5140\n';
let pc = iptv.parse_playlist_text(csv_sample);
assert_eq('pc_format', pc.format, 'csv');
assert_eq('pc_count', pc.parsed_count, 2);
assert_eq('pc_ch0_fcc', pc.channels[0].fcc, '10.9.9.9:8027');
assert_eq('pc_ch1_proto', pc.channels[1].proto, 'udp');

let m3u_rich = iptv.generate_m3u(pm.channels, { mode: 'http', host: '192.168.1.1', port: 5140, backend: 'rtl9617c_msd', default_fcc: '10.8.8.8:8027' });
assert_true('m3u_rich_logo', index(m3u_rich, 'tvg-logo="https://img.example.com/cctv1.png"') > 0);
assert_true('m3u_rich_tvg', index(m3u_rich, 'tvg-name="CCTV1"') > 0);
assert_true('m3u_rich_ch_fcc_override', index(m3u_rich, 'http://192.168.1.1:5140/rtp/239.45.3.209:5140?fcc=10.1.2.3:8027') > 0);
assert_true('m3u_rich_def_fcc_fallback', index(m3u_rich, 'http://192.168.1.1:5140/udp/239.45.3.210:5140?fcc=10.8.8.8:8027') > 0);

let txt_out = iptv.generate_txt(pt.channels, { mode: 'http', host: '192.168.1.1', port: 5140, backend: 'rtl9617c_msd' });
assert_true('txt_out_grp0', index(txt_out, '央视,#genre#\nCCTV-1,http://192.168.1.1:5140/rtp/239.1.1.1:5140\n') == 0);
assert_true('txt_out_grp1', index(txt_out, '卫视,#genre#\n湖南卫视,http://192.168.1.1:5140/udp/239.1.1.2:5140\n') > 0);

assert_eq('utf8_trunc_cjk', iptv.utf8_truncate('央视超清', 7), '央视');

/* 9. Batch import_channels & clear_channels state machine on mock UCI */
function make_channel_uci(initial) {
	let store = {};
	for (let k in (initial || {}))
		store[k] = initial[k];
	let commits = 0;
	return {
		store: store,
		commits: function() { return commits; },
		load: function() {},
		commit: function() { commits++; },
		get: function(pkg, sid, opt) {
			if (!(sid in store))
				return null;
			return opt != null ? store[sid][opt] : store[sid]['.type'];
		},
		set: function(pkg, sid, opt, val) {
			if (val == null) {
				if (!(sid in store))
					store[sid] = { '.name': sid };
				store[sid]['.type'] = opt;
			} else {
				if (!(sid in store))
					store[sid] = { '.name': sid };
				store[sid][opt] = val;
			}
		},
		delete: function(pkg, sid, opt) {
			if (!(sid in store))
				return;
			if (opt == null)
				delete store[sid];
			else
				delete store[sid][opt];
		},
		foreach: function(pkg, stype, cb) {
			for (let sid in store) {
				if (store[sid]['.type'] == stype)
					cb(store[sid]);
			}
		}
	};
}

let cctv_uci = make_channel_uci();
let cctv_import = iptv.import_channels(cctv_uci, { content: cctv_sample, finalize: false });
assert_true('cctv_import_text', cctv_import.ok && cctv_import.added == 2);
assert_eq('cctv_uci_id', cctv_uci.store.ch_1.tvg_id, '1');
assert_eq('cctv_uci_group', cctv_uci.store.ch_1.category, '央视');
assert_eq('cctv_uci_tvg_name', cctv_uci.store.ch_1.tvg_name, 'CCTV1');
assert_eq('cctv_uci_logo', cctv_uci.store.ch_1.logo, 'http://epg.51zmt.top:8000/tb1/CCTV/CCTV1.png');
let cctv_update = iptv.import_channels(cctv_uci, { channels: [cctv.channels[1]], mode: 'update', finalize: false });
assert_true('cctv_import_list_update', cctv_update.ok && cctv_update.updated == 1);
assert_eq('cctv_uci_updated_id', cctv_uci.store.ch_2.tvg_id, '02');
let cctv_roundtrip = iptv.parse_playlist_text(iptv.generate_m3u([cctv_uci.store.ch_2], { mode: 'mcast' }));
assert_eq('cctv_roundtrip_id', cctv_roundtrip.channels[0].tvg_id, '02');
assert_eq('cctv_roundtrip_title', cctv_roundtrip.channels[0].name, 'CCTV2-HD,备用');
assert_eq('cctv_roundtrip_group', cctv_roundtrip.channels[0].category, '央视,高清');
assert_eq('cctv_roundtrip_logo', cctv_roundtrip.channels[0].logo, 'http://epg.51zmt.top:8000/tb1/CCTV/CCTV2.png');

let cu = make_channel_uci({
	ch_1: { '.name': 'ch_1', '.type': 'channel', name: 'Old-CCTV1', category: 'Old', proto: 'rtp', group_ip: '239.1.1.1', group_port: '5140' }
});

let dry = iptv.import_channels(cu, { content: txt_sample, mode: 'merge', dry_run: true });
assert_true('imp_dry_ok', dry.ok && dry.dry_run === true);
assert_eq('imp_dry_add', dry.to_add, 1);
assert_eq('imp_dry_skip_existing', dry.skipped_existing, 1);
assert_eq('imp_dry_no_commit', cu.commits(), 0);

let mrg = iptv.import_channels(cu, { content: txt_sample, mode: 'merge' });
assert_true('imp_merge_ok', mrg.ok && mrg.added == 1 && mrg.skipped_existing == 1 && mrg.total_saved == 2);
assert_eq('imp_merge_kept_old_name', cu.store.ch_1.name, 'Old-CCTV1');
assert_eq('imp_merge_single_commit', cu.commits(), 1);

let upd = iptv.import_channels(cu, { content: txt_sample, mode: 'update' });
assert_true('imp_upd_ok', upd.ok && upd.added == 0 && upd.updated == 2 && upd.total_saved == 2);
assert_eq('imp_upd_new_name', cu.store.ch_1.name, 'CCTV-1');
assert_eq('imp_upd_new_cat', cu.store.ch_1.category, '央视');

let clr_cat = iptv.clear_channels(cu, '卫视');
assert_true('clr_cat_ok', clr_cat.ok && clr_cat.removed == 1 && clr_cat.remaining == 1);

let rep = iptv.import_channels(cu, { content: csv_sample, mode: 'replace' });
assert_true('imp_rep_ok', rep.ok && rep.added == 2 && rep.total_saved == 2);
assert_eq('imp_rep_ch1_name', cu.store.ch_1.name, 'CCTV-4K');

let clr_all = iptv.clear_channels(cu, '');
assert_true('clr_all_ok', clr_all.ok && clr_all.removed == 2 && clr_all.remaining == 0);

/* Guard against ucode non-hoisting ReferenceError inside apply_uplink_and_proxy */
let app_u = {
	load: function() {},
	commit: function() {},
	get: function() { return null; },
	get_all: function() { return {}; },
	set: function() {},
	delete: function() {},
	foreach: function() {}
};
let app_off = iptv.apply_uplink_and_proxy(app_u, { uplink: { mode: 'off' }, http_proxy: { enabled: false }, hw_m2u: { enabled: false } });
assert_true('apply_off_no_ref_err', app_off && app_off.ok === true && app_off.mode == 'off');

/* 10. Composable L2 + L3 Hybrid Mode (resolve_uplink_capabilities, resolve_runtime_devs, apply) */
let c_off = iptv.resolve_uplink_capabilities({ mode: 'off' });
assert_true('cap_off', c_off.ok && c_off.mode == 'off' && c_off.l2_mode == 'off' && !c_off.l3_enabled);

let c_ded = iptv.resolve_uplink_capabilities({ mode: 'dedicated' });
assert_true('cap_ded', c_ded.ok && c_ded.mode == 'dedicated' && c_ded.l2_mode == 'dedicated' && c_ded.has_l2 && !c_ded.has_l3);

let c_l3 = iptv.resolve_uplink_capabilities({ mode: 'l3_fusion' });
assert_true('cap_l3', c_l3.ok && c_l3.mode == 'l3_fusion' && c_l3.l2_mode == 'off' && !c_l3.has_l2 && c_l3.has_l3);

let c_hyb_ded = iptv.resolve_uplink_capabilities({ l2_mode: 'dedicated', l3_enabled: true });
assert_true('cap_hyb_ded', c_hyb_ded.ok && c_hyb_ded.mode == 'hybrid' && c_hyb_ded.l2_mode == 'dedicated' && c_hyb_ded.has_l2 && c_hyb_ded.has_l3);

let c_hyb_sl = iptv.resolve_uplink_capabilities({ l2_mode: 'single_line', l3_enabled: '1' });
assert_true('cap_hyb_sl', c_hyb_sl.ok && c_hyb_sl.mode == 'hybrid' && c_hyb_sl.l2_mode == 'single_line' && c_hyb_sl.has_l2 && c_hyb_sl.has_l3);

let c_bad = iptv.resolve_uplink_capabilities({ mode: 'bogus' });
assert_true('cap_bad_rejected', !c_bad.ok);

let d_l3 = iptv.resolve_runtime_devs({ mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '3964', mcast_vid: '4000' });
assert_eq('dev_l3_up', d_l3.up_dev, 'pon0.3964');
assert_eq('dev_l3_mcast', d_l3.mcast_dev, 'pon0.4000');
assert_eq('dev_l3_if', d_l3.l3_dev, 'pon0.3964');
assert_eq('dev_l3_mcast_if', d_l3.l3_mcast_dev, 'pon0.4000');
assert_eq('dev_l3_igmp_if_default_same', d_l3.l3_igmp_dev, '');
assert_eq('dev_l3_join_if_default_mcast', d_l3.l3_join_dev, 'pon0.4000');

let d_l3_biz = iptv.resolve_runtime_devs({ mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '45', mcast_vid: '51', mcast_igmp_on_business: true });
assert_eq('dev_l3_biz_mcast', d_l3_biz.l3_mcast_dev, 'pon0.51');
assert_eq('dev_l3_biz_igmp', d_l3_biz.l3_igmp_dev, 'pon0.45');
assert_eq('dev_l3_biz_join', d_l3_biz.l3_join_dev, 'pon0.45');

let d_hyb = iptv.resolve_runtime_devs({ l2_mode: 'dedicated', l3_enabled: true, upstream_tagged: true, upstream_vid: '3964', mcast_vid: '4000' });
assert_eq('dev_hyb_up', d_hyb.up_dev, 'pon0.3964');
assert_eq('dev_hyb_mcast', d_hyb.mcast_dev, 'pon0.4000');
assert_eq('dev_hyb_l3_if', d_hyb.l3_dev, 'br-iptv');
assert_eq('dev_hyb_l3_mcast_if', d_hyb.l3_mcast_dev, 'br-iptv');
assert_eq('dev_hyb_l3_igmp_if', d_hyb.l3_igmp_dev, '');
assert_eq('dev_hyb_l3_join_if', d_hyb.l3_join_dev, 'br-iptv');

let d_pppoe = iptv.resolve_runtime_devs({ mode: 'l3_fusion', l3_proto: 'pppoe', upstream_tagged: true, upstream_vid: '45' });
assert_eq('dev_pppoe_l3_if', d_pppoe.l3_dev, 'pppoe-iptv');
assert_eq('dev_pppoe_l3_mcast_if', d_pppoe.l3_mcast_dev, 'pppoe-iptv');
assert_eq('dev_pppoe_l3_igmp_if', d_pppoe.l3_igmp_dev, '');
assert_eq('dev_pppoe_l3_join_if', d_pppoe.l3_join_dev, 'pppoe-iptv');

let d_pppoe_dual = iptv.resolve_runtime_devs({ mode: 'l3_fusion', l3_proto: 'pppoe', upstream_tagged: true, upstream_vid: '45', mcast_vid: '51', mcast_igmp_on_business: true });
assert_eq('dev_pppoe_dual_mcast_if', d_pppoe_dual.l3_mcast_dev, 'pon0.51');
assert_eq('dev_pppoe_dual_igmp_if', d_pppoe_dual.l3_igmp_dev, 'pppoe-iptv');
assert_eq('dev_pppoe_dual_join_if', d_pppoe_dual.l3_join_dev, 'pppoe-iptv');

let d_override = iptv.resolve_runtime_devs({ mode: 'l3_fusion', l3_proto: 'pppoe', upstream_tagged: true, upstream_vid: '45' },
	{ msd_mcast_iface: 'pppoe-iptv', msd_igmp_iface: 'pon0.45', msd_ucast_iface: 'pppoe-iptv' });
assert_eq('dev_override_mcast_if', d_override.l3_mcast_dev, 'pppoe-iptv');
assert_eq('dev_override_igmp_if', d_override.l3_igmp_dev, 'pon0.45');
assert_eq('dev_override_ucast_if', d_override.l3_dev, 'pppoe-iptv');

let d_override_mcast = iptv.resolve_runtime_devs({ mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '45' },
	{ msd_mcast_iface: 'pppoe-iptv' });
assert_eq('dev_override_mcast_only_if', d_override_mcast.l3_mcast_dev, 'pppoe-iptv');
assert_eq('dev_override_mcast_only_igmp_if', d_override_mcast.l3_igmp_dev, '');
assert_eq('dev_override_mcast_only_join_if', d_override_mcast.l3_join_dev, 'pppoe-iptv');

/* Multi-package mock UCI for end-to-end apply_uplink_and_proxy hybrid verification */
function make_multi_uci(init) {
	let pkgs = init || {};
	return {
		pkgs: pkgs,
		load: function() {},
		commit: function() {},
		get: function(pkg, sid, opt) {
			let p = pkgs[pkg];
			if (!p || !(sid in p)) return null;
			return opt == null ? p[sid]['.type'] : p[sid][opt];
		},
		get_all: function(pkg, sid) {
			let p = pkgs[pkg];
			return (p && sid in p) ? p[sid] : null;
		},
		set: function(pkg, sid, opt, val) {
			if (!(pkg in pkgs)) pkgs[pkg] = {};
			if (val == null) {
				if (!(sid in pkgs[pkg])) pkgs[pkg][sid] = { '.name': sid };
				pkgs[pkg][sid]['.type'] = opt;
			} else {
				if (!(sid in pkgs[pkg])) pkgs[pkg][sid] = { '.name': sid };
				pkgs[pkg][sid][opt] = val;
			}
		},
		delete: function(pkg, sid, opt) {
			if (!(pkg in pkgs) || !(sid in pkgs[pkg])) return;
			if (opt == null) delete pkgs[pkg][sid];
			else delete pkgs[pkg][sid][opt];
		},
		foreach: function(pkg, stype, cb) {
			let p = pkgs[pkg];
			if (!p) return;
			for (let sid in p) {
				if (p[sid]['.type'] == stype)
					cb(p[sid]);
			}
		}
	};
}

/* Hybrid with single_line + dual-VLAN + L3 static proxy (works on host without /sys/class/net/lanX? test WAN-VLAN conflict guard too!) */
let hu = make_multi_uci({
	network: {
		wan: { '.name': 'wan', '.type': 'interface', device: 'pon0.3961', proto: 'pppoe' },
		br_lan: { '.name': 'br_lan', '.type': 'device', name: 'br-lan', type: 'bridge', ports: ['lan1', 'lan2', 'lan3', 'lan4'] }
	}
});

/* Guard: hybrid with L2 passthrough must reject sharing Internet WAN VLAN */
let h_wan_clash = iptv.apply_uplink_and_proxy(hu, {
	uplink: {
		l2_mode: 'single_line', l3_enabled: true,
		upstream_tagged: true, upstream_vid: '3961', mcast_vid: '4000',
		downstream_vid: '43', lan_ports: ['lan4'], l3_proto: 'static', l3_ipaddr: '10.254.254.2/30'
	},
	http_proxy: { enabled: true, backend: 'rtl9617c_msd', port: 5140 }
});
assert_true('hyb_rejects_shared_wan_vlan', !h_wan_clash.ok && index(h_wan_clash.error, 'conflicts with Internet WAN') >= 0);

/* Pure L3 Fusion may share PPPoE WAN VLAN (3961 + 4000) and builds pon0.4000 + iptv_mcast */
let l3_ok = iptv.apply_uplink_and_proxy(hu, {
	uplink: {
		l2_mode: 'off', l3_enabled: true,
		upstream_tagged: true, upstream_vid: '3961', mcast_vid: '4000',
		l3_proto: 'static', l3_ipaddr: '10.254.254.2/30'
	},
	http_proxy: { enabled: true, backend: 'rtl9617c_msd', port: 5140 }
});
assert_true('pure_l3_shared_wan_ok', l3_ok.ok && l3_ok.mode == 'l3_fusion' && l3_ok.l2_mode == 'off' && l3_ok.l3_enabled === true);
assert_eq('pure_l3_iptv_dev', hu.pkgs.network.iptv.device, 'pon0.3961');
assert_eq('pure_l3_has_iptv_mcast', hu.pkgs.network.iptv_mcast.device, 'pon0.4000');
assert_eq('pure_l3_no_br_iptv', hu.pkgs.network.iptv_bridge, null);
assert_eq('pure_l3_persisted_l2', hu.pkgs.rtl9617c_iptv_v2.uplink.l2_mode, 'off');
assert_eq('pure_l3_persisted_l3', hu.pkgs.rtl9617c_iptv_v2.uplink.l3_enabled, '1');
assert_eq('pure_l3_persisted_igmp_biz_default_0', hu.pkgs.rtl9617c_iptv_v2.uplink.mcast_igmp_on_business, '0');
assert_eq('pure_l3_persisted_inherit_ip_default_1', hu.pkgs.rtl9617c_iptv_v2.uplink.mcast_inherit_ip, '1');
assert_eq('pure_l3_persisted_fast_leave_default_0', hu.pkgs.rtl9617c_iptv_v2.uplink.l3_fast_leave, '0');

/* Dual-VLAN L3 with cloned MAC & opt-in business-VLAN IGMP + fast_leave */
let hu2 = make_multi_uci({
	network: {
		wan: { '.name': 'wan', '.type': 'interface', device: 'pon0.3961', proto: 'pppoe' },
		br_lan: { '.name': 'br_lan', '.type': 'device', name: 'br-lan', type: 'bridge', ports: ['lan1', 'lan2', 'lan3', 'lan4'] }
	}
});
let l3_dual_mac = iptv.apply_uplink_and_proxy(hu2, {
	uplink: {
		l2_mode: 'off', l3_enabled: true,
		upstream_tagged: true, upstream_vid: '3964', mcast_vid: '4000',
		macaddr: 'aa:bb:cc:dd:ee:11',
		l3_proto: 'dhcp', mcast_igmp_on_business: false, mcast_inherit_ip: true,
		l3_fast_leave: false, l3_query_interval: ''
	},
	http_proxy: { enabled: false }
});
assert_true('dual_l3_mac_ok', l3_dual_mac.ok);
assert_eq('dual_l3_pon_vlan_mac', hu2.pkgs.network.iptv_pon_vlan.macaddr, 'aa:bb:cc:dd:ee:11');
assert_eq('dual_l3_mcast_vlan_mac_inherited', hu2.pkgs.network.iptv_mcast_vlan.macaddr, 'aa:bb:cc:dd:ee:11');
assert_eq('dual_l3_igmp_biz_0', hu2.pkgs.rtl9617c_iptv_v2.uplink.mcast_igmp_on_business, '0');
assert_eq('dual_l3_qint_empty_deleted', hu2.pkgs.rtl9617c_iptv_v2.uplink.l3_query_interval, null);

let l3_dual_optin = iptv.apply_uplink_and_proxy(hu2, {
	uplink: {
		l2_mode: 'off', l3_enabled: true,
		upstream_tagged: true, upstream_vid: '45', mcast_vid: '51',
		l3_proto: 'dhcp', mcast_igmp_on_business: true, mcast_inherit_ip: false,
		l3_fast_leave: true, l3_query_interval: '60'
	},
	http_proxy: { enabled: false }
});
assert_true('dual_l3_optin_ok', l3_dual_optin.ok);
assert_eq('dual_l3_optin_igmp_biz_1', hu2.pkgs.rtl9617c_iptv_v2.uplink.mcast_igmp_on_business, '1');
assert_eq('dual_l3_optin_inherit_0', hu2.pkgs.rtl9617c_iptv_v2.uplink.mcast_inherit_ip, '0');
assert_eq('dual_l3_optin_fast_leave_1', hu2.pkgs.rtl9617c_iptv_v2.uplink.l3_fast_leave, '1');
assert_eq('dual_l3_optin_qint_60', hu2.pkgs.rtl9617c_iptv_v2.uplink.l3_query_interval, '60');

/* Note: on CI host without /sys/class/net/lan4, lan_ports filter empties; verify non-empty check fails cleanly */
let h_noports = iptv.apply_uplink_and_proxy(hu, {
	uplink: {
		l2_mode: 'dedicated', l3_enabled: true,
		upstream_tagged: true, upstream_vid: '3964', mcast_vid: '4000',
		lan_ports: [], l3_proto: 'static', l3_ipaddr: '10.254.254.2/30'
	},
	http_proxy: { enabled: true, backend: 'rtl9617c_msd', port: 5140 }
});
assert_true('hyb_requires_lan_port', !h_noports.ok && index(h_noports.error, 'Select at least one') >= 0);

if (failed > 0) {
	warn(sprintf('test_iptv_v2: %d passed, %d FAILED\n', passed, failed));
	exit(1);
}
printf('test_iptv_v2: %d/%d assertions PASSED\n', passed, passed);
exit(0);
