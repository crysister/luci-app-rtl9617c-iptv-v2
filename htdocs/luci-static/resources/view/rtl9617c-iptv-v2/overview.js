'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require rtl9617c-iptv-v2.common as iptv';

var CAPABILITY_CARDS = [
	{
		id: 'dedicated',
		kind: 'l2',
		title: _('Dedicated STB Port'),
		badge: _('L2 · Combinable'),
		desc: _('Bridge PON IPTV VLAN(s) directly to selected LAN port(s) via br-iptv for operator STBs requiring ISP DHCP/auth passthrough. Can run alongside L3 br-lan distribution.')
	},
	{
		id: 'single_line',
		kind: 'l2',
		title: _('Single-Line VLAN'),
		badge: _('L2 · Combinable'),
		desc: _('Carry Internet (untagged) and IPTV (802.1Q tagged VLAN) over one Ethernet cable to a smart switch or STB. Can run alongside L3 br-lan distribution.')
	},
	{
		id: 'l3_fusion',
		kind: 'l3',
		title: _('L3 Fusion & br-lan Unicast'),
		badge: _('Combinable'),
		desc: _('Terminate IPTV at L3 (Static / Option 60 & 121 / PPPoE) for br-lan HTTP Unicast Proxy (MSD/FCC), L3 Multicast, and PE M2U. Combine with L2 Passthrough for Hybrid mode.')
	},
	{
		id: 'off',
		kind: 'off',
		title: _('Disabled'),
		badge: _('Off'),
		desc: _('Disable managed IPTV interfaces, restore any moved LAN ports back to br-lan, and stop IPTV proxies & PE M2U.')
	}
];

function syncDerivedCaps(f) {
	var l2 = f.l2_mode;
	if (l2 !== 'dedicated' && l2 !== 'single_line')
		l2 = 'off';
	var l3 = !!f.l3_enabled;
	f.l2_mode = l2;
	f.l3_enabled = l3;
	if (l2 !== 'off' && l3)
		f.mode = 'hybrid';
	else if (l2 !== 'off')
		f.mode = l2;
	else if (l3)
		f.mode = 'l3_fusion';
	else
		f.mode = 'off';
}

function hydrateCapsFromUplink(f) {
	var hasExplicit = (f.l2_mode !== undefined && f.l2_mode !== null) || (f.l3_enabled !== undefined && f.l3_enabled !== null);
	if (!hasExplicit) {
		var m = f.mode || 'off';
		if (m === 'dedicated' || m === 'single_line') {
			f.l2_mode = m;
			f.l3_enabled = false;
		} else if (m === 'l3_fusion') {
			f.l2_mode = 'off';
			f.l3_enabled = true;
		} else if (m === 'hybrid') {
			f.l2_mode = 'dedicated';
			f.l3_enabled = true;
		} else {
			f.l2_mode = 'off';
			f.l3_enabled = false;
		}
	}
	syncDerivedCaps(f);
}

var ISP_PRESETS = [
	{
		id: 'ct_single',
		label: _('China Telecom (VLAN 43 · Static)'),
		apply: {
			l3_enabled: true, upstream_tagged: true, upstream_vid: '43', mcast_vid: '',
			upstream_pcp: '4', mcast_pcp: '', l3_proto: 'static', l3_ipaddr: '10.254.254.2/30',
			l3_gateway: '', auth_type: 'none', ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'ct_dual',
		label: _('China Telecom Dual-VLAN (45 + 51 · Opt60/121)'),
		apply: {
			l3_enabled: true, upstream_tagged: true, upstream_vid: '45', mcast_vid: '51',
			upstream_pcp: '4', mcast_pcp: '4', l3_proto: 'dhcp', auth_type: 'ascii',
			l3_vendorid: 'CTCIPTV', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'bj_cu_dual',
		label: _('Beijing Unicom Dual-VLAN (3964 + 4000 · DHCP)'),
		apply: {
			l3_enabled: true, upstream_tagged: true, upstream_vid: '3964', mcast_vid: '4000',
			upstream_pcp: '', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'none',
			l3_vendorid: '', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'cu_single',
		label: _('China Unicom (VLAN 3964 · Opt60/121)'),
		apply: {
			l3_enabled: true, upstream_tagged: true, upstream_vid: '3964', mcast_vid: '',
			upstream_pcp: '4', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'ascii',
			l3_vendorid: 'CUIPTV', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'cm_single',
		label: _('China Mobile (VLAN 42 · DHCP)'),
		apply: {
			l3_enabled: true, upstream_tagged: true, upstream_vid: '42', mcast_vid: '',
			upstream_pcp: '', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'none',
			l3_vendorid: '', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	}
];

function backendDisplayName(id) {
	if (id === 'rtl9617c_msd') return 'rtl9617c-iptv-msd';
	return id || 'rtl9617c-iptv-msd';
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		iptv.ensureCss();
		return iptv.callStatus();
	},

	buildKpiStrip: function(st) {
		var cfg = st.config || {};
		var up = cfg.uplink || {};
		var px = cfg.http_proxy || {};
		var hw = st.hw || {};
		var bk = st.backends || {};
		var pe = st.pe || {};
		var rt = st.runtime || {};
		var msd = st.msd_status || null;
		var dh = st.dhcp_state || {};
		var lease = dh.lease || {};
		var opt121 = dh.opt121_routes || [];

		var mceCls = (hw.mcast_hw && hw.mce_ready) ? 'is-good' : 'is-warn';
		var mceTitle = hw.mcast_hw ? (hw.mce_ready ? _('HW MCE Active') : _('HW MCE Standby')) : _('Software Only');

		var pxRunning = (px.backend === 'rtl9617c_msd' && bk.rtl9617c_msd && bk.rtl9617c_msd.running) ||
		                (px.backend === 'rtp2httpd' && bk.rtp2httpd && bk.rtp2httpd.running) ||
		                (px.backend === 'msd_lite' && bk.msd_lite && bk.msd_lite.running) ||
		                (px.backend === 'udpxy' && bk.udpxy && bk.udpxy.running);
		var pxCls = pxRunning ? 'is-good' : (px.enabled ? 'is-warn' : '');
		var pxStatus = pxRunning ? _('Running') : (px.enabled ? _('Configured') : _('Off'));
		var pxSub = (px.backend === 'rtl9617c_msd' && msd && msd.running)
			? (String(msd.active_channels || 0) + ' ' + _('ch') + ' · ' +
			   String(msd.active_clients || 0) + ' ' + _('clients') + ' · ' +
			   iptv.fmtMbps(msd.total_kbps || 0))
			: ((px.fcc_enabled ? 'FCC ' : '') +
			   (px.backend === 'rtp2httpd' && px.zerocopy_on_send ? 'Zero-Copy ' : '') +
			   (px.rtsp_enabled ? 'RTSP' : ''));

		var peCores = pe.cores || [];
		var m2uPkts = 0, m2uBytes = 0, m2uActive = false;
		for (var i = 0; i < peCores.length; i++) {
			m2uPkts += Number(peCores[i].m2u_packets || 0);
			m2uBytes += Number(peCores[i].m2u_bytes || 0);
			if (peCores[i].m2u_active)
				m2uActive = true;
		}
		var peCls = m2uActive ? 'is-info' : (pe.wfo_managed ? 'is-warn' : '');
		var peVal = pe.wfo_managed ? _('Wi-Fi WFO') : (m2uActive ? iptv.fmtCount(m2uPkts) + ' pkts' : _('Standby'));
		var peSub = pe.wfo_managed
			? _('PE0/PE1 owned by wireless WFO; use HTTP proxy + ASIC MCE')
			: (m2uActive
				? (iptv.fmtBytes(m2uBytes) + ' · ' + (hw.m2u_cls_rules ? hw.m2u_cls_rules.length : 0) + ' CLS')
				: _('0% ARM CPU hardware 1-to-N UDP/RTP offload'));

		var upActive = up.mode && up.mode !== 'off';
		var upCls = upActive ? (rt.up_operstate === 'up' ? 'is-good' : 'is-accent') : '';
		var upVal = upActive ? (lease.ip ? lease.ip : (up.mode === 'hybrid' ? 'br-iptv' : rt.up_dev)) : _('Disabled');
		var upSub = upActive
			? ((up.mode === 'hybrid' ? (_('Hybrid L2+L3') + ' · ') : '') +
			   (lease.ip ? ((rt.l3_dev || rt.up_dev) + ' · ') : '') +
			   (up.mode === 'hybrid' && !lease.ip ? (rt.up_dev + ' · ') : '') +
			   (rt.mcast_dev ? (rt.mcast_dev + ' · ') : '') +
			   (opt121.length ? ('Opt121:' + opt121.length + ' · ') : '') +
			   (bk.omcproxy && bk.omcproxy.running ? 'omcproxy ON' : 'omcproxy OFF') +
			   (bk.m2u_joiner && bk.m2u_joiner.running ? ' · joiner ON' : ''))
			: _('Select a mode below to enable IPTV');

		return E('div', { 'class': 'ri-kpi-grid' }, [
			E('div', { 'class': 'ri-kpi ' + mceCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('ASIC MCE Replication')),
					E('span', { 'class': 'ri-pill ' + mceCls }, mceTitle)
				]),
				E('div', { 'class': 'ri-kpi-value' }, iptv.fmtCount(hw.mce_out || 0)),
				E('div', { 'class': 'ri-kpi-sub' },
					_('In') + ': ' + iptv.fmtCount(hw.mce_in || 0) + ' · ' +
					_('L3 Flows') + ': ' + (hw.l3_flows ? hw.l3_flows.length : 0) + ' · ' +
					_('L2 MDB') + ': ' + (hw.mdb_groups ? hw.mdb_groups.length : 0))
			]),
			E('div', { 'class': 'ri-kpi ' + pxCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('HTTP Unicast Proxy')),
					E('span', { 'class': 'ri-pill ' + pxCls }, pxStatus)
				]),
				E('div', { 'class': 'ri-kpi-value' }, backendDisplayName(px.backend) + ':' + (px.port || 5140)),
				E('div', { 'class': 'ri-kpi-sub' }, pxSub || _('HTTP multicast-to-unicast relay'))
			]),
			E('div', { 'class': 'ri-kpi ' + peCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('PE 0-CPU M2U')),
					E('span', { 'class': 'ri-pill ' + peCls }, m2uActive ? _('0% CPU') : (pe.wfo_managed ? _('WFO') : _('Idle')))
				]),
				E('div', { 'class': 'ri-kpi-value' }, peVal),
				E('div', { 'class': 'ri-kpi-sub' }, peSub)
			]),
			E('div', { 'class': 'ri-kpi ' + upCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('Uplink & Control')),
					E('span', { 'class': 'ri-pill ' + upCls }, upActive ? (rt.up_operstate || 'down') : _('Off'))
				]),
				E('div', { 'class': 'ri-kpi-value' }, upVal),
				E('div', { 'class': 'ri-kpi-sub' }, upSub)
			])
		]);
	},

	buildTopology: function(form, st) {
		var mode = form.mode || 'off';
		var l2Mode = form.l2_mode || ((mode === 'dedicated' || mode === 'single_line') ? mode : 'off');
		var hasL2 = (l2Mode === 'dedicated' || l2Mode === 'single_line');
		var hasL3 = !!form.l3_enabled || mode === 'l3_fusion' || mode === 'hybrid';
		var upDev = form.upstream_tagged
			? ('pon0.' + (form.upstream_vid || '?'))
			: 'pon0';
		var mcastDev = form.mcast_vid ? ('pon0.' + form.mcast_vid) : null;
		var px = (st.config && st.config.http_proxy) || {};
		var m2 = (st.config && st.config.hw_m2u) || {};
		var pe = st.pe || {};

		var lanes = [];
		if (!hasL2 && !hasL3) {
			lanes.push(E('div', { 'class': 'ri-lane' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('IPTV Pipeline Disabled')),
					E('span', { 'class': 'ri-lane-sub' }, _('All LAN ports remain in br-lan; no IPTV bridge, proxy, or PE M2U rules active.'))
				]),
				E('span', { 'class': 'ri-pill' }, _('Off'))
			]));
		}
		if (l2Mode === 'dedicated') {
			lanes.push(E('div', { 'class': 'ri-lane is-on' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('L2 ASIC Bridge (br-iptv · mcast_hw=1)')),
					E('span', { 'class': 'ri-lane-sub' }, _('Dedicated STB Ports') + ': ' + ((form.lan_ports && form.lan_ports.length) ? form.lan_ports.join(', ') : _('None selected')))
				]),
				E('span', { 'class': 'ri-pill is-good' }, _('0% CPU'))
			]));
		} else if (l2Mode === 'single_line') {
			lanes.push(E('div', { 'class': 'ri-lane is-on' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('L2 Single-Line 802.1Q Multiplex (br-iptv)')),
					E('span', { 'class': 'ri-lane-sub' },
						((form.lan_ports && form.lan_ports.length) ? form.lan_ports.join(', ') : _('None selected')) +
						' · VLAN ' + (form.downstream_vid || '?') +
						(form.downstream_pcp !== '' ? (' · PCP ' + form.downstream_pcp) : ''))
				]),
				E('span', { 'class': 'ri-pill is-good' }, _('0% CPU'))
			]));
		}
		if (hasL3) {
			lanes.push(E('div', { 'class': 'ri-lane ' + (form.l3_omcproxy ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, hasL2 ? _('Lane 1 · L3 Multicast Proxy (omcproxy via br-iptv)') : _('Lane 1 · L3 ASIC Multicast (omcproxy + L3FE MCE)')),
					E('span', { 'class': 'ri-lane-sub' }, _('Native rtp:// / udp:// multicast to STB, Kodi, VLC across LAN'))
				]),
				E('span', { 'class': 'ri-pill ' + (form.l3_omcproxy ? 'is-good' : '') },
					form.l3_omcproxy ? (hasL2 ? _('Active · Hybrid') : _('Active · 0% CPU')) : _('Off'))
			]));
			lanes.push(E('div', { 'class': 'ri-lane ' + (px.enabled ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('Lane 2 · HTTP/TCP Unicast Proxy') + ' (' + backendDisplayName(px.backend) + (hasL2 ? ' · br-iptv' : '') + ')'),
					E('span', { 'class': 'ri-lane-sub' }, _('Wi-Fi phones, Apple TV, Smart TVs, Web Player · FCC Fast Zap + RTSP'))
				]),
				E('span', { 'class': 'ri-pill ' + (px.enabled ? 'is-accent' : '') }, px.enabled ? (':' + (px.port || 5140)) : _('Configure in Tab 2'))
			]));
			lanes.push(E('div', { 'class': 'ri-lane ' + (m2.enabled && !pe.wfo_managed ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('Lane 3 · Taroko PE 0-CPU Hardware M2U (CLS -> PE -> DMA LSO)')),
					E('span', { 'class': 'ri-lane-sub' }, _('Direct 1-to-N UDP/RTP multicast-to-unicast offload bypassing ARM CPU completely'))
				]),
				E('span', { 'class': 'ri-pill ' + (pe.wfo_managed ? 'is-warn' : (m2.enabled ? 'is-info' : '')) },
					pe.wfo_managed ? _('WFO Owned') : (m2.enabled ? ('PE' + (m2.pe_core || 1) + ' · 0% CPU') : _('Configure in Tab 3')))
			]));
		}

		var upMeta = mcastDev
			? (form.mcast_igmp_on_business
				? (_('Auth/IGMP') + ': ' + upDev + ' | ' + _('Multicast') + ': ' + mcastDev)
				: (_('Auth/Unicast') + ': ' + upDev + ' | ' + _('IGMP & Multicast') + ': ' + mcastDev))
			: (_('Uplink') + ': ' + upDev + (form.upstream_pcp !== '' ? (' (PCP ' + form.upstream_pcp + ')') : ''));
		if (hasL2 && hasL3)
			upMeta += ' ➔ br-iptv (L2+L3)';
		if (hasL3 && form.l3_proto === 'dhcp')
			upMeta += ' · Table ' + (form.ip4table || 108) + (form.auth_type && form.auth_type !== 'none' ? (' · Opt60:' + form.auth_type) : '');

		return E('div', { 'class': 'ri-topo' }, [
			E('div', { 'class': 'ri-topo-node ' + (mode !== 'off' ? 'is-active' : '') }, [
				E('div', { 'class': 'ri-topo-node-title' }, [
					E('span', {}, _('PON Optical Uplink')),
					E('span', { 'class': 'ri-pill ' + (mode !== 'off' ? 'is-good' : '') }, mode !== 'off' ? (hasL2 && hasL3 ? (upDev + ' + br-iptv') : upDev) : _('Idle'))
				]),
				E('div', { 'class': 'ri-topo-node-sub' }, upMeta)
			]),
			E('div', { 'class': 'ri-topo-arrow' }, '➔'),
			E('div', { 'class': 'ri-topo-lanes' }, lanes)
		]);
	},

	buildDhcpCard: function(st) {
		var cfg = st.config || {};
		var up = cfg.uplink || {};
		var dh = st.dhcp_state || {};
		var lease = dh.lease || {};
		var routes = dh.opt121_routes || [];
		var opt60 = dh.active_opt60_hex || '';
		var hasL3 = !!up.l3_enabled || up.mode === 'l3_fusion' || up.mode === 'hybrid';

		if (!hasL3 || (up.l3_proto !== 'dhcp' && !lease.ip && !routes.length && !opt60))
			return null;

		var kvs = [
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('IPTV DHCP Lease IP')),
				E('div', { 'class': 'ri-kv-val' }, lease.ip ? (lease.ip + (lease.subnet ? (' / ' + lease.subnet) : '')) : _('Waiting for lease...'))
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('IPTV Gateway')),
				E('div', { 'class': 'ri-kv-val' }, lease.router || '-')
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('Isolated Table / DNS')),
				E('div', { 'class': 'ri-kv-val' }, 'Table ' + (lease.ip4table || up.ip4table || 108) + (lease.dns ? (' · ' + lease.dns) : ''))
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('Last Lease Event')),
				E('div', { 'class': 'ri-kv-val' }, lease.action ? (lease.action + (lease.updated ? (' · ' + lease.updated) : '')) : _('None'))
			])
		];

		var routeRows = routes.length ? routes.map(function(r) {
			var isDef = (r.dest === '0.0.0.0/0');
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, r.dest),
				E('td', { 'class': 'ri-mono' }, r.gw),
				E('td', { 'class': 'ri-mono' }, 'Table ' + (lease.ip4table || up.ip4table || 108)),
				E('td', {}, isDef
					? E('span', { 'class': 'ri-pill is-warn' }, _('Isolated Only (No WAN Hijack)'))
					: (up.sync_opt121_main
						? E('span', { 'class': 'ri-pill is-good' }, _('Synced to Main (metric 208)'))
						: E('span', { 'class': 'ri-pill' }, _('Table Isolated'))))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '4', 'class': 'ri-empty' }, _('No Option 121 / 249 classless static routes received yet.')) ]) ];

		var body = [
			E('div', { 'class': 'ri-card-head' }, [
				E('div', {}, [
					E('h3', { 'class': 'ri-card-title' }, _('Live DHCP Lease & Option 121/249 Auth Routes')),
					E('p', { 'class': 'ri-card-desc' }, _('Isolated routing table keeps IPTV leases from hijacking your main WAN or TUN proxy while exposing EPG/auth/FCC subnets cleanly.'))
				]),
				E('span', { 'class': 'ri-pill ' + (lease.ip ? 'is-good' : 'is-accent') },
					lease.ip ? (_('Leased') + ' · ' + routes.length + ' ' + _('routes')) : _('Standby'))
			]),
			E('div', { 'class': 'ri-kv-grid' }, kvs)
		];

		if (opt60) {
			body.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-bottom:14px' }, [
				E('span', {}, 'Option 60 (0x3c): ' + opt60),
				E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-ghost',
					'click': function() { iptv.copyText('0x3c:' + opt60, _('Option 60 hex copied')); }
				}, _('Copy Hex'))
			]));
		}

		body.push(E('div', { 'class': 'ri-table-wrap' }, [
			E('table', { 'class': 'ri-table' }, [
				E('thead', {}, [
					E('tr', {}, [
						E('th', {}, _('Destination CIDR')),
						E('th', {}, _('Next-Hop Gateway')),
						E('th', {}, _('Routing Table')),
						E('th', {}, _('Main Table Policy'))
					])
				]),
				E('tbody', {}, routeRows)
			])
		]));

		return E('div', { 'class': 'ri-card' }, body);
	},

	buildTelemetryTable: function(st) {
		var hw = st.hw || {};
		var l3 = hw.l3_flows || [];
		var mdb = hw.mdb_groups || [];

		var l3Body = l3.length ? l3.map(function(f) {
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, f.family + ' ' + f.proto),
				E('td', { 'class': 'ri-mono' }, f.src + ' -> ' + f.dst),
				E('td', { 'class': 'ri-mono' }, f.in_dev + ' -> ' + f.out_dev),
				E('td', { 'class': 'ri-mono' }, f.ports),
				E('td', { 'class': 'ri-mono' }, iptv.fmtCount(f.pkts)),
				E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(f.bytes))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('No active L3 hardware multicast flows right now.')) ]) ];

		var mdbBody = mdb.length ? mdb.map(function(g) {
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, g.addr),
				E('td', { 'class': 'ri-mono' }, String(g.vid)),
				E('td', { 'class': 'ri-mono' }, String(g.mcgid)),
				E('td', { 'class': 'ri-mono' }, String(g.mce)),
				E('td', { 'class': 'ri-mono' }, g.ports),
				E('td', {}, g.host ? E('span', { 'class': 'ri-pill is-accent' }, _('Host')) : E('span', { 'class': 'ri-pill is-good' }, _('HW Only')))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('No active L2 MDB multicast groups learned.')) ]) ];

		return E('div', { 'class': 'ri-card' }, [
			E('div', { 'class': 'ri-card-head' }, [
				E('div', {}, [
					E('h3', { 'class': 'ri-card-title' }, _('Live ASIC Multicast Telemetry (L3FE MCE & L2 MDB)')),
					E('p', { 'class': 'ri-card-desc' }, _('Real-time hardware multicast replication groups offloaded by %s L3FE / L2FE silicon.').format((st && st.soc) || 'ASIC'))
				]),
				E('span', { 'class': 'ri-pill ' + (hw.mce_ready ? 'is-good' : 'is-warn') },
					'MCE err=' + (hw.mce_err || '0x00000000') + ' · drop=' + (hw.mce_zero_drop || 0))
			]),
			E('div', { 'class': 'ri-table-wrap', 'style': 'margin-bottom:14px' }, [
				E('table', { 'class': 'ri-table' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, _('Proto')),
							E('th', {}, _('Multicast Flow (Src -> Group)')),
							E('th', {}, _('Interfaces')),
							E('th', {}, _('HW Ports')),
							E('th', {}, _('Packets')),
							E('th', {}, _('Bytes'))
						])
					]),
					E('tbody', {}, l3Body)
				])
			]),
			E('div', { 'class': 'ri-table-wrap' }, [
				E('table', { 'class': 'ri-table' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, _('L2 MDB Group')),
							E('th', {}, _('VID')),
							E('th', {}, _('MCGID')),
							E('th', {}, _('MCE')),
							E('th', {}, _('Member Ports')),
							E('th', {}, _('Path'))
						])
					]),
					E('tbody', {}, mdbBody)
				])
			])
		]);
	},

	render: function(initialStatus) {
		var self = this;
		var state = initialStatus || {};
		var cfg = state.config || {};
		var form = Object.assign({}, cfg.uplink || {});
		form.lan_ports = Array.isArray(form.lan_ports) ? form.lan_ports.slice() : [];
		form.l3_password = '';
		form.l3_password_clear = false;
		form.auth_pass = '';
		form.auth_pass_clear = false;
		hydrateCapsFromUplink(form);
		var opt60Preview = null;

		var kpiHost = E('div');
		var topoHost = E('div');
		var formHost = E('div');
		var dhcpHost = E('div');
		var teleHost = E('div');
		var bannerHost = E('div');
		var busy = false;

		function refreshLiveContainers(st) {
			state = st;
			dom.content(kpiHost, self.buildKpiStrip(st));
			dom.content(topoHost, self.buildTopology(form, st));
			var dhcpCard = self.buildDhcpCard(st);
			dom.content(dhcpHost, dhcpCard ? [ dhcpCard ] : []);
			dom.content(teleHost, self.buildTelemetryTable(st));

			var banners = [];
			var curEnv = (st.config && st.config.env) || {};
			if (curEnv.wan_mcast_drop && form.mode !== 'off') {
				banners.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('QoS v2 Idle Multicast Drop (CLS 111) Detected')),
						E('div', {}, _('Applying IPTV v2 will automatically disable QoS v2 WAN idle multicast drop so IPTV multicast streams can enter cleanly.'))
					])
				]));
			}
			if (curEnv.v1_present && form.mode === 'off') {
				banners.push(E('div', { 'class': 'ri-banner is-info' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('Existing IPTV v1 Configuration Detected')),
						E('div', {}, _('Your router already has IPTV v1 configured in pon.iptv. Click "Import from IPTV v1" above to migrate settings in one click.'))
					])
				]));
			}
			dom.content(bannerHost, banners);
		}

		function renderForm() {
			syncDerivedCaps(form);
			var availPorts = (state.config && state.config.env && state.config.env.available_lan_ports) || ['lan1', 'lan2', 'lan3', 'lan4'];
			var wanVid = state.config && state.config.env ? state.config.env.wan_vid : null;
			var mode = form.mode || 'off';
			var l2Mode = form.l2_mode || 'off';
			var hasL2 = (l2Mode === 'dedicated' || l2Mode === 'single_line');
			var hasL3 = !!form.l3_enabled;

			var modeCards = CAPABILITY_CARDS.map(function(m) {
				var sel = (m.kind === 'l2') ? (l2Mode === m.id)
					: (m.kind === 'l3') ? hasL3
					: (!hasL2 && !hasL3);
				return E('button', {
					'type': 'button',
					'class': 'ri-mode-card' + (sel ? ' is-selected' : ''),
					'click': function() {
						if (m.kind === 'off') {
							form.l2_mode = 'off';
							form.l3_enabled = false;
						} else if (m.kind === 'l2') {
							form.l2_mode = (form.l2_mode === m.id) ? 'off' : m.id;
						} else if (m.kind === 'l3') {
							form.l3_enabled = !form.l3_enabled;
						}
						syncDerivedCaps(form);
						renderForm();
						dom.content(topoHost, self.buildTopology(form, state));
					}
				}, [
					E('div', { 'class': 'ri-mode-head' }, [
						E('span', { 'class': 'ri-mode-title' }, (sel && m.kind !== 'off' ? '✓ ' : '') + m.title),
						E('span', { 'class': 'ri-pill ' + (sel ? (m.kind === 'l3' ? 'is-accent' : (m.kind === 'l2' ? 'is-good' : '')) : '') },
							sel && m.kind !== 'off' ? _('Enabled') : m.badge)
					]),
					E('span', { 'class': 'ri-mode-desc' }, m.desc)
				]);
			});

			var presetBar = E('div', { 'class': 'ri-presets' }, [
				E('span', { 'class': 'ri-presets-label' }, _('ISP Quick Presets') + ':')
			].concat(ISP_PRESETS.map(function(p) {
				return E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-ghost',
					'click': function() {
						Object.assign(form, p.apply);
						syncDerivedCaps(form);
						opt60Preview = null;
						renderForm();
						dom.content(topoHost, self.buildTopology(form, state));
						ui.addNotification(null, E('p', _('Preset loaded; review VLAN ID and click Apply Configuration.')), 'info');
					}
				}, p.label);
			})));

			var fields = [];
			if (hasL2 && hasL3) {
				fields.push(E('div', { 'class': 'ri-banner is-info' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('Hybrid L2 + L3 Mode Active (STB Port Passthrough + br-lan Unicast Proxy)')),
						E('div', {}, _('br-iptv bridges the selected STB port(s) directly to PON IPTV VLAN(s) while also serving as the router L3 uplink for br-lan HTTP Unicast Proxy & omcproxy. Tip: if your physical STB authenticates via DHCP/PPPoE, choose Static IPv4 (dummy IP) on the router L3 side to avoid session conflicts, and do not clone the physical STB MAC onto br-iptv.'))
					])
				]));
			}
			if (mode !== 'off') {
				var checkItems = [
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.upstream_tagged ? 'checked' : null,
							'change': function(ev) {
								form.upstream_tagged = ev.target.checked;
								renderForm();
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}),
						E('span', {}, _('Upstream PON 802.1Q VLAN Tagged'))
					]),
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.mcast_hw ? 'checked' : null,
							'change': function(ev) { form.mcast_hw = ev.target.checked; }
						}),
						E('span', {}, _('%s ASIC Hardware Multicast (mcast_hw=1)').format((state && state.soc) || 'ASIC'))
					]),
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.igmp_snooping ? 'checked' : null,
							'change': function(ev) { form.igmp_snooping = ev.target.checked; }
						}),
						E('span', {}, _('IGMP Snooping'))
					])
				];
				if (hasL2) {
					checkItems.push(E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.multicast_querier ? 'checked' : null,
							'change': function(ev) { form.multicast_querier = ev.target.checked; }
						}),
						E('span', {}, _('Bridge Multicast Querier'))
					]));
				}
				if (hasL3) {
					checkItems.push(E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.l3_omcproxy ? 'checked' : null,
							'change': function(ev) {
								form.l3_omcproxy = ev.target.checked;
								renderForm();
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}),
						E('span', {}, _('Enable L3 ASIC Multicast Proxy (omcproxy)'))
					]));
					if (form.l3_omcproxy) {
						checkItems.push(E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.l3_fast_leave ? 'checked' : null,
								'change': function(ev) { form.l3_fast_leave = ev.target.checked; }
							}),
							E('span', {}, _('omcproxy Fast Leave (fast_leave)'))
						]));
					}
				}
				fields.push(E('div', { 'class': 'ri-check-row' }, checkItems));

				var upGrid = [];
				if (form.upstream_tagged) {
					upGrid.push(E('div', { 'class': 'ri-field' }, [
						E('label', {}, _('Upstream IPTV VLAN ID (1-4094)')),
						E('input', {
							'type': 'number', 'min': '1', 'max': '4094',
							'value': form.upstream_vid || '',
							'placeholder': '43 / 45 / 3964',
							'input': function(ev) {
								form.upstream_vid = ev.target.value;
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}),
						E('span', { 'class': 'ri-help' }, wanVid ? (_('Must differ from Internet WAN VLAN in L2 modes; L3 Fusion may share PPPoE WAN VLAN') + ' (' + wanVid + ')') : _('Operator IPTV VLAN on pon0'))
					]));
				}
				upGrid.push(E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Separate Multicast VLAN (Optional Dual-VLAN)')),
					E('input', {
						'type': 'number', 'min': '1', 'max': '4094',
						'value': form.mcast_vid || '',
						'placeholder': _('Leave empty for single VLAN (e.g. 51)'),
						'input': function(ev) {
							var hadMcast = !!(form.mcast_vid && String(form.mcast_vid).trim());
							form.mcast_vid = ev.target.value;
							var hasMcast = !!(form.mcast_vid && String(form.mcast_vid).trim());
							if (hadMcast !== hasMcast) renderForm();
							dom.content(topoHost, self.buildTopology(form, state));
						}
					}),
					E('span', { 'class': 'ri-help' }, _('Used when ISP separates business/auth VLAN from RTP multicast VLAN. In L3 mode IGMP/MLD joins default to this multicast VLAN.'))
				]));
				upGrid.push(E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Upstream 802.1p Priority (PCP 0-7)')),
					E('input', {
						'type': 'number', 'min': '0', 'max': '7',
						'value': form.upstream_pcp || '',
						'placeholder': _('Optional (e.g. 4)'),
						'input': function(ev) { form.upstream_pcp = ev.target.value; }
					}),
					E('span', { 'class': 'ri-help' }, _('Optional QoS priority mark on upstream IPTV VLAN frames.'))
				]));
				if (form.mcast_vid && String(form.mcast_vid).trim() !== '') {
					upGrid.push(E('div', { 'class': 'ri-field' }, [
						E('label', {}, _('Multicast VLAN 802.1p Priority (PCP 0-7)')),
						E('input', {
							'type': 'number', 'min': '0', 'max': '7',
							'value': form.mcast_pcp || '',
							'placeholder': _('Optional (e.g. 4)'),
							'input': function(ev) { form.mcast_pcp = ev.target.value; }
						})
					]));
					if (hasL3 && !hasL2) {
						upGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Multicast VLAN Static IPv4 (Optional)')),
							E('input', {
								'type': 'text',
								'value': form.mcast_ipaddr || '',
								'placeholder': _('Leave empty to auto-inherit business VLAN IP (or e.g. 10.254.254.6/30)'),
								'input': function(ev) { form.mcast_ipaddr = ev.target.value; }
							})
						]));
					}
				}
				fields.push(E('div', { 'class': 'ri-form-grid' }, upGrid));

				if (hasL3 && !hasL2 && form.mcast_vid && String(form.mcast_vid).trim() !== '') {
					fields.push(E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.mcast_inherit_ip !== false ? 'checked' : null,
								'change': function(ev) { form.mcast_inherit_ip = ev.target.checked; }
							}),
							E('span', {}, _('Auto-Inherit Business VLAN IPv4 on Multicast VLAN (IGMP Source IP)'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.mcast_igmp_on_business ? 'checked' : null,
								'change': function(ev) {
									form.mcast_igmp_on_business = ev.target.checked;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}),
							E('span', {}, _('Send IGMP/MLD Joins on Business VLAN (Advanced ISP Opt-In)'))
						])
					]));
				}

				if (hasL2) {
					var portChips = availPorts.map(function(p) {
						var active = form.lan_ports.indexOf(p) >= 0;
						return E('button', {
							'type': 'button',
							'class': 'ri-port-chip' + (active ? ' is-on' : ''),
							'click': function() {
								var idx = form.lan_ports.indexOf(p);
								if (idx >= 0) form.lan_ports.splice(idx, 1);
								else form.lan_ports.push(p);
								renderForm();
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}, [
							E('span', {}, active ? '✓' : '+'),
							E('span', {}, p.toUpperCase())
						]);
					});
					fields.push(E('div', { 'class': 'ri-field', 'style': 'margin-bottom:14px' }, [
						E('label', {}, l2Mode === 'dedicated' ? _('Select Dedicated STB LAN Port(s)') : _('Select Single-Line Trunk LAN Port(s)')),
						E('div', { 'class': 'ri-port-chips' }, portChips),
						E('span', { 'class': 'ri-help' }, l2Mode === 'dedicated'
							? _('Selected ports are moved out of br-lan into br-iptv (at least one port stays in br-lan).')
							: _('Selected ports remain in br-lan for Internet while carrying tagged IPTV VLAN.'))
					]));
				}

				if (l2Mode === 'single_line') {
					fields.push(E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Downstream Single-Line VLAN ID (1-4094)')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '4094',
								'value': form.downstream_vid || '',
								'placeholder': '43',
								'input': function(ev) {
									form.downstream_vid = ev.target.value;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Downstream 802.1p Priority (0-7)')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '7',
								'value': form.downstream_pcp || '',
								'placeholder': _('Optional'),
								'input': function(ev) { form.downstream_pcp = ev.target.value; }
							})
						])
					]));
				}

				if (hasL3) {
					var l3Grid = [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('L3 Uplink Authentication Protocol')),
							E('select', {
								'change': function(ev) {
									form.l3_proto = ev.target.value;
									renderForm();
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}, [
								E('option', { 'value': 'static', 'selected': form.l3_proto === 'static' ? 'selected' : null }, _('Static IPv4 (Dummy / Operator Static)')),
								E('option', { 'value': 'dhcp', 'selected': form.l3_proto === 'dhcp' ? 'selected' : null }, _('DHCP (Telecom/Unicom Option 60 / 61 / 121)')),
								E('option', { 'value': 'pppoe', 'selected': form.l3_proto === 'pppoe' ? 'selected' : null }, _('PPPoE'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('LAN IGMP/MLD Querier Interval (sec)')),
							E('input', {
								'type': 'number', 'min': '11', 'max': '31744',
								'value': form.l3_query_interval != null ? String(form.l3_query_interval) : '',
								'placeholder': '125',
								'input': function(ev) { form.l3_query_interval = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('Interval for omcproxy to query LAN clients (RFC default 125s; leave empty for default). Does not control upstream ISP rejoin.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Clone STB MAC Address (Optional)')),
							E('input', {
								'type': 'text',
								'value': form.macaddr || '',
								'placeholder': 'aa:bb:cc:dd:ee:ff',
								'input': function(ev) { form.macaddr = ev.target.value.trim(); }
							}),
							E('span', { 'class': 'ri-help' }, _('Clone operator STB MAC on the IPTV VLAN(s) when ISP binds DHCP/FCC/IGMP to MAC.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Isolated Routing Table ID (ip4table)')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '252',
								'value': String(form.ip4table || 108),
								'input': function(ev) {
									form.ip4table = Number(ev.target.value) || 108;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}),
							E('span', { 'class': 'ri-help' }, _('Default 108; prevents IPTV default route from colliding with main WAN or TUN.'))
						])
					];

					if (form.l3_proto === 'static') {
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Static IPv4 CIDR Address')),
							E('input', {
								'type': 'text',
								'value': form.l3_ipaddr || '10.254.254.2/30',
								'placeholder': '10.254.254.2/30',
								'input': function(ev) { form.l3_ipaddr = ev.target.value; }
							})
						]));
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Static IPv4 Gateway (Optional)')),
							E('input', {
								'type': 'text',
								'value': form.l3_gateway || '',
								'placeholder': _('Optional gateway (isolated to ip4table)'),
								'input': function(ev) { form.l3_gateway = ev.target.value.trim(); }
							})
						]));
					} else if (form.l3_proto === 'pppoe') {
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('PPPoE Username')),
							E('input', {
								'type': 'text',
								'value': form.l3_username || '',
								'input': function(ev) { form.l3_username = ev.target.value; }
							})
						]));
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('PPPoE Password')),
							E('input', {
								'type': 'password',
								'value': form.l3_password || '',
								'placeholder': form.l3_password_set ? _('Saved (leave empty to keep)') : '',
								'input': function(ev) { form.l3_password = ev.target.value; }
							})
						]));
					}

					fields.push(E('div', { 'class': 'ri-form-grid' }, l3Grid));

					if (form.l3_proto === 'dhcp') {
						var authType = form.auth_type || 'none';
						var authAlgo = form.auth_algo || 'plain';
						var optGrid = [
							E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 Authentication Mode')),
								E('select', {
									'change': function(ev) {
										form.auth_type = ev.target.value;
										opt60Preview = null;
										renderForm();
										dom.content(topoHost, self.buildTopology(form, state));
									}
								}, [
									E('option', { 'value': 'none', 'selected': authType === 'none' ? 'selected' : null }, _('None (Standard DHCP)')),
									E('option', { 'value': 'ascii', 'selected': authType === 'ascii' ? 'selected' : null }, _('ASCII Vendor ID (e.g. CTCIPTV / CUIPTV)')),
									E('option', { 'value': 'hex', 'selected': authType === 'hex' ? 'selected' : null }, _('Raw Hex Payload (0x3c)')),
									E('option', { 'value': 'auth', 'selected': authType === 'auth' ? 'selected' : null }, _('Account Auth Template (Plain / MD5 / TLV)'))
								])
							]),
							E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('DHCP Option 12 Hostname')),
								E('input', {
									'type': 'text',
									'value': form.l3_hostname || '',
									'placeholder': _('Optional STB hostname'),
									'input': function(ev) { form.l3_hostname = ev.target.value; }
								})
							])
						];

						if (authType === 'ascii') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('DHCP Option 60 Vendor ID')),
								E('input', {
									'type': 'text',
									'value': form.l3_vendorid || '',
									'placeholder': 'CTCIPTV / CUIPTV / IPTV_STB',
									'input': function(ev) { form.l3_vendorid = ev.target.value; }
								})
							]));
						} else if (authType === 'hex') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 Hex Bytes (0x3c)')),
								E('input', {
									'type': 'text',
									'value': form.opt60_hex || '',
									'placeholder': '0x3c:43544349505456...',
									'input': function(ev) { form.opt60_hex = ev.target.value; }
								}),
								E('span', { 'class': 'ri-help' }, _('Accepts raw hex bytes with optional 0x3c: prefix or colon separators.'))
							]));
						} else if (authType === 'auth') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 Auth Algorithm')),
								E('select', {
									'change': function(ev) {
										form.auth_algo = ev.target.value;
										opt60Preview = null;
										renderForm();
									}
								}, [
									E('option', { 'value': 'plain', 'selected': authAlgo === 'plain' ? 'selected' : null }, _('Template Plain Text')),
									E('option', { 'value': 'md5_pass', 'selected': authAlgo === 'md5_pass' ? 'selected' : null }, _('Template MD5(pass)')),
									E('option', { 'value': 'md5_user_pass', 'selected': authAlgo === 'md5_user_pass' ? 'selected' : null }, _('Template MD5(user+pass)')),
									E('option', { 'value': 'tlv_plain', 'selected': authAlgo === 'tlv_plain' ? 'selected' : null }, _('Binary TLV (Vendor + User + Pass)')),
									E('option', { 'value': 'tlv_md5', 'selected': authAlgo === 'tlv_md5' ? 'selected' : null }, _('Binary TLV (Vendor + User + MD5(user+pass))'))
								])
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Auth Vendor Prefix')),
								E('input', {
									'type': 'text',
									'value': form.auth_vendor || 'CTCIPTV',
									'placeholder': 'CTCIPTV',
									'input': function(ev) { form.auth_vendor = ev.target.value; }
								})
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('IPTV Auth Account / User')),
								E('input', {
									'type': 'text',
									'value': form.auth_user || '',
									'placeholder': _('ISP IPTV username'),
									'input': function(ev) { form.auth_user = ev.target.value; }
								})
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('IPTV Auth Password')),
								E('input', {
									'type': 'password',
									'value': form.auth_pass || '',
									'placeholder': form.auth_pass_set ? _('Saved (leave empty to keep)') : '',
									'input': function(ev) { form.auth_pass = ev.target.value; form.auth_pass_clear = false; }
								})
							]));
							if (authAlgo !== 'tlv_plain' && authAlgo !== 'tlv_md5') {
								optGrid.push(E('div', { 'class': 'ri-field' }, [
									E('label', {}, _('Auth Payload Template')),
									E('input', {
										'type': 'text',
										'value': form.auth_template || '{vendor}|{user}|{pass}',
										'placeholder': '{vendor}|{user}|{pass}',
										'input': function(ev) { form.auth_template = ev.target.value; }
									}),
									E('span', { 'class': 'ri-help' }, _('Placeholders: {vendor} {user} {pass} {md5_pass} {md5_user_pass} {md5_colon} {mac} {mac_raw} {ts}'))
								]));
							}
						}

						optGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Option 61 Client ID (Optional Hex or Text)')),
							E('input', {
								'type': 'text',
								'value': form.clientid || '',
								'placeholder': _('Leave empty or enter hex/text'),
								'input': function(ev) { form.clientid = ev.target.value; }
							})
						]));
						optGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('DHCP Requested Options (Option 55 / reqopts)')),
							E('input', {
								'type': 'text',
								'value': form.reqopts || '1 3 6 15 28 33 121 249',
								'placeholder': '1 3 6 15 28 33 121 249',
								'input': function(ev) { form.reqopts = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('Includes 121 (RFC 3442) and 249 (MS Classless Routes) for Telecom/Unicom IPTV.'))
						]));

						var subNodes = [
							E('div', { 'class': 'ri-subpanel-head' }, [
								E('span', { 'class': 'ri-subpanel-title' }, _('Telecom / Unicom DHCP Option 60 / 61 / 121 Auth & Routing')),
								E('button', {
									'type': 'button',
									'class': 'ri-btn ri-btn-sm ri-btn-ghost',
									'click': function() {
										iptv.callPreviewOpt60(form).then(function(r) {
											opt60Preview = r || { ok: false, error: _('Preview failed') };
											renderForm();
										}, function(err) {
											opt60Preview = { ok: false, error: String(err && err.message || err) };
											renderForm();
										});
									}
								}, _('Preview Option 60 Hex'))
							]),
							E('div', { 'class': 'ri-form-grid' }, optGrid),
							E('div', { 'class': 'ri-check-row', 'style': 'margin-bottom:0' }, [
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.sync_opt121_main ? 'checked' : null,
										'change': function(ev) { form.sync_opt121_main = ev.target.checked; }
									}),
									E('span', {}, _('Sync Option 121/249 Routes to Main Table (LAN EPG / Auth / FCC)'))
								]),
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.clientid_clone_mac ? 'checked' : null,
										'change': function(ev) { form.clientid_clone_mac = ev.target.checked; }
									}),
									E('span', {}, _('Auto-build Option 61 from MAC (01+MAC)'))
								]),
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.strict_reqopts ? 'checked' : null,
										'change': function(ev) { form.strict_reqopts = ev.target.checked; }
									}),
									E('span', {}, _('Strict Requested Options Only (defaultreqopts=0)'))
								])
							])
						];

						if (opt60Preview) {
							if (opt60Preview.ok) {
								var hexStr = opt60Preview.hex ? ('0x3c:' + opt60Preview.hex) : _('(empty — Option 60 disabled)');
								subNodes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-top:12px' }, [
									E('span', {}, hexStr + (opt60Preview.text ? ('  [' + opt60Preview.text + ']') : '')),
									opt60Preview.hex ? E('button', {
										'type': 'button',
										'class': 'ri-btn ri-btn-sm ri-btn-primary',
										'click': function() { iptv.copyText('0x3c:' + opt60Preview.hex, _('Option 60 hex copied')); }
									}, _('Copy Hex')) : E('span')
								]));
							} else {
								subNodes.push(E('div', { 'class': 'ri-banner is-warn', 'style': 'margin-top:12px;margin-bottom:0' }, [
									E('div', { 'class': 'ri-banner-body' }, opt60Preview.error || _('Invalid Option 60 settings'))
								]));
							}
						}

						fields.push(E('div', { 'class': 'ri-subpanel' }, subNodes));
					}
				}
			}

			var applyBtn = E('button', {
				'type': 'button',
				'class': 'ri-btn ri-btn-primary',
				'disabled': busy ? 'disabled' : null,
				'click': function() {
					busy = true;
					renderForm();
					iptv.callApply(form, {}, {}).then(function(res) {
						busy = false;
						if (res && res.ok) {
							ui.addNotification(null, E('p', _('IPTV v2 uplink & topology configuration applied successfully.')), 'info');
							if (res.warnings && res.warnings.length) {
								res.warnings.forEach(function(w) {
									ui.addNotification(null, E('p', w), 'warning');
								});
							}
							return iptv.callStatus().then(function(st) {
								Object.assign(form, (st.config && st.config.uplink) || {});
								form.lan_ports = Array.isArray(form.lan_ports) ? form.lan_ports.slice() : [];
								hydrateCapsFromUplink(form);
								form.l3_password = '';
								form.auth_pass = '';
								form.auth_pass_clear = false;
								refreshLiveContainers(st);
								renderForm();
							});
						} else {
							ui.addNotification(null, E('p', (res && res.error) || _('Failed to apply IPTV configuration.')), 'danger');
							renderForm();
						}
					}, function(err) {
						busy = false;
						ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						renderForm();
					});
				}
			}, busy ? _('Applying...') : _('Apply Configuration'));

			var activeModePill = mode === 'hybrid'
				? E('span', { 'class': 'ri-pill is-info' }, _('Hybrid: L2 Passthrough + L3 br-lan'))
				: (mode === 'l3_fusion'
					? E('span', { 'class': 'ri-pill is-accent' }, _('Pure L3 Fusion'))
					: (mode === 'dedicated'
						? E('span', { 'class': 'ri-pill is-good' }, _('Pure L2 Dedicated STB'))
						: (mode === 'single_line'
							? E('span', { 'class': 'ri-pill is-good' }, _('Pure L2 Single-Line VLAN'))
							: E('span', { 'class': 'ri-pill' }, _('Off')))));

			dom.content(formHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('Topology & Uplink Wizard')),
							E('p', { 'class': 'ri-card-desc' }, _('Capabilities are combinable: enable L2 STB port passthrough, L3 br-lan distribution (HTTP Unicast Proxy / omcproxy / PE M2U), or both simultaneously in Hybrid mode.'))
						]),
						activeModePill
					]),
					E('div', { 'class': 'ri-mode-grid' }, modeCards),
					presetBar
				].concat(fields).concat([
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('All settings remain synchronized with %s hardware multicast (mcast_hw) and IPTV v1.').format((state && state.soc) || 'ASIC')),
						E('div', { 'class': 'ri-actions' }, [ applyBtn ])
					])
				]))
			]);
		}

		refreshLiveContainers(state);
		renderForm();

		poll.add(function() {
			return iptv.callStatus().then(function(st) {
				if (st && st.config)
					refreshLiveContainers(st);
			}).catch(function() {});
		}, 5);

		return E('div', { 'class': 'rtliptv' }, [
			E('div', { 'class': 'ri-header' }, [
				E('div', {}, [
					E('div', { 'class': 'ri-eyebrow' }, ((state && state.soc) || 'RTL9617C') + ' · IPTV v2 Fusion'),
					E('h2', {}, _('IPTV v2 Hardware Fusion Cockpit')),
					E('p', { 'class': 'ri-subtitle' }, _('Unites Telecom/Unicom Option 60/121 auth & isolated routing, L2/L3 ASIC hardware multicast, built-in MSD/FCC HTTP unicast proxy, and Taroko PE 0% ARM CPU hardware M2U.'))
				]),
				E('div', { 'class': 'ri-actions' }, [
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-ghost',
						'click': function() {
							iptv.callImportV1().then(function(res) {
								if (res && res.ok) {
									ui.addNotification(null, E('p', _('Imported IPTV v1 settings; review and click Apply Configuration.')), 'info');
									return iptv.callStatus().then(function(st) {
										Object.assign(form, (st.config && st.config.uplink) || {});
										form.lan_ports = Array.isArray(form.lan_ports) ? form.lan_ports.slice() : [];
										hydrateCapsFromUplink(form);
										refreshLiveContainers(st);
										renderForm();
									});
								} else {
									ui.addNotification(null, E('p', (res && res.error) || _('No IPTV v1 configuration found.')), 'warning');
								}
							}, function(err) {
								ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
							});
						}
					}, _('Import from IPTV v1')),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-danger',
						'click': function() {
							iptv.callDisableAll().then(function(res) {
								if (res && res.ok) {
									ui.addNotification(null, E('p', _('IPTV v2 services disabled and LAN ports restored.')), 'info');
									return iptv.callStatus().then(function(st) {
										Object.assign(form, (st.config && st.config.uplink) || {});
										form.lan_ports = Array.isArray(form.lan_ports) ? form.lan_ports.slice() : [];
										hydrateCapsFromUplink(form);
										refreshLiveContainers(st);
										renderForm();
									});
								}
							});
						}
					}, _('Disable All'))
				])
			]),
			bannerHost,
			kpiHost,
			E('div', { 'class': 'ri-card' }, [
				E('div', { 'class': 'ri-card-head' }, [
					E('div', {}, [
						E('h3', { 'class': 'ri-card-title' }, _('Live Data-Plane Architecture')),
						E('p', { 'class': 'ri-card-desc' }, _('Visual overview of active PON uplink and hardware/software multicast-to-unicast lanes.'))
					])
				]),
				topoHost
			]),
			formHost,
			dhcpHost,
			teleHost
		]);
	}
});
