'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require network';
'require rtl9617c-iptv-v2.common as iptv';

var BACKENDS = [
	{
		id: 'rtl9617c_msd',
		title: 'rtl9617c-iptv-msd',
		badge: _('Built-in · Recommended'),
		desc: _('Zero-dependency C11 stream hub with China Telecom/Unicom FCC fast channel switching, RTSP playback, 188B TS alignment precache, and dual-VLAN separation.')
	},
	{
		id: 'rtp2httpd',
		title: 'rtp2httpd',
		badge: _('Full Featured'),
		desc: _('High-efficiency C proxy with FCC fast channel switching, RTSP timeshift, MSG_ZEROCOPY send, M3U auto-rewrite, and built-in Web /player & /status.')
	},
	{
		id: 'msd_lite',
		title: 'msd_lite',
		badge: _('Lightweight'),
		desc: _('Ultra-lightweight multi-stream UDP-to-HTTP daemon (/udp/<group>:<port>) optimized for minimal RAM footprint.')
	},
	{
		id: 'udpxy',
		title: 'udpxy',
		badge: _('Classic'),
		desc: _('Classic OpenWrt UDP/RTP-to-HTTP relay (/rtp/ & /udp/) compatible with legacy playlists and players.')
	}
];

function msdModePill(mode) {
	if (mode === 'fcc_burst')
		return E('span', { 'class': 'ri-pill is-info' }, _('FCC Fast-Burst'));
	if (mode === 'fcc_sync')
		return E('span', { 'class': 'ri-pill is-accent' }, _('FCC Syncing'));
	return E('span', { 'class': 'ri-pill is-good' }, _('Multicast'));
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		iptv.ensureCss();
		return Promise.all([
			iptv.callStatus(),
			L.resolveDefault(Promise.resolve().then(function() { return network.getDevices(); }), []),
			L.resolveDefault(Promise.resolve().then(function() { return network.getNetworks(); }), [])
		]);
	},

	render: function(initialResult) {
		var loaded = Array.isArray(initialResult) ? initialResult : [ initialResult, [], [] ];
		var state = loaded[0] || {};
		var netDevices = Array.isArray(loaded[1]) ? loaded[1] : [];
		var netNetworks = Array.isArray(loaded[2]) ? loaded[2] : [];
		var cfg = state.config || {};
		var form = Object.assign({}, cfg.http_proxy || {});
		if (['rtl9617c_msd', 'rtp2httpd', 'msd_lite', 'udpxy'].indexOf(form.backend) < 0)
			form.backend = 'rtl9617c_msd';
		var ifaceNames = [];
		for (var di = 0; di < netDevices.length; di++) {
			var ndeV = netDevices[di];
			var ndName = ndeV && typeof ndeV.getName === 'function' ? ndeV.getName() : (ndeV && ndeV.name);
			if (ndName && ndName !== 'lo' && ifaceNames.indexOf(ndName) < 0)
				ifaceNames.push(ndName);
		}
		['msd_mcast_iface', 'msd_igmp_iface', 'msd_ucast_iface', 'r2h_mcast_iface', 'r2h_ucast_iface', 'udpxy_mcast_iface'].forEach(function(k) {
			var v = form[k] && form[k] !== 'auto' ? form[k] : '';
			if (v && ifaceNames.indexOf(v) < 0)
				ifaceNames.push(v);
		});
		ifaceNames.sort();
		var netNames = [];
		for (var ni = 0; ni < netNetworks.length; ni++) {
			var nn = netNetworks[ni];
			var netName = nn && typeof nn.getName === 'function' ? nn.getName() : (nn && nn.name);
			if (netName && netNames.indexOf(netName) < 0)
				netNames.push(netName);
		}
		netNames.sort();
		var busy = false;

		var genState = {
			proto: 'rtp',
			group_ip: '239.45.3.209',
			group_port: '5140',
			fcc_srv: form.default_fcc || ''
		};
		var newCh = { name: '', category: 'IPTV', proto: 'rtp', group_ip: '', group_port: '', fcc: '', tvg_id: '', tvg_name: '', logo: '' };
		var importOpen = false;
		var importTab = 'file';
		var importState = {
			mode: 'merge',
			default_category: 'IPTV',
			text: '',
			fileName: '',
			fileSize: 0,
			url: '',
			busy: false,
			progress: '',
			preview: null,
			parsedChannels: null
		};
		var chFilter = { category: '', query: '' };

		var topHost = E('div');
		var liveHost = E('div');
		var formHost = E('div');
		var genHost = E('div');
		var chHost = E('div');
		var chTableHost = E('div');
		var importPreviewHost = E('div');

		function lanIp() {
			return (state.config && state.config.env && state.config.env.lan_ip) || window.location.hostname || '192.168.1.1';
		}

		function ifaceOptions(current, autoLabel) {
			var cur = current && current !== 'auto' ? current : '';
			var opts = [E('option', { 'value': '', 'selected': cur === '' ? 'selected' : null }, autoLabel)];
			ifaceNames.forEach(function(name) {
				opts.push(E('option', { 'value': name, 'selected': cur === name ? 'selected' : null }, name));
			});
			return opts;
		}

		function ifaceField(label, help, field, autoLabel) {
			return E('div', { 'class': 'ri-field' }, [
				E('label', {}, label),
				E('select', {
					'change': function(ev) { form[field] = ev.target.value; }
				}, ifaceOptions(form[field], autoLabel)),
				E('span', { 'class': 'ri-help' }, help)
			]);
		}

		function networkField(label, help, field, autoLabel) {
			var cur = form[field] && form[field] !== 'auto' ? String(form[field]) : '';
			var opts = [E('option', { 'value': '', 'selected': cur === '' ? 'selected' : null }, autoLabel)];
			netNames.forEach(function(name) {
				opts.push(E('option', { 'value': name, 'selected': cur === name ? 'selected' : null }, name));
			});
			if (cur && netNames.indexOf(cur) < 0)
				opts.push(E('option', { 'value': cur, 'selected': 'selected' }, cur));
			return E('div', { 'class': 'ri-field' }, [
				E('label', {}, label),
				E('select', {
					'change': function(ev) { form[field] = ev.target.value; }
				}, opts),
				E('span', { 'class': 'ri-help' }, help)
			]);
		}

		function renderTop() {
			var mode = (state.config && state.config.uplink && state.config.uplink.mode) || 'off';
			var hasL3 = !!(state.config && state.config.uplink && state.config.uplink.l3_enabled) || mode === 'l3_fusion' || mode === 'hybrid';
			var bk = state.backends || {};
			var px = form;
			var msd = state.msd_status || null;
			var nodes = [];

			if (!hasL3) {
				nodes.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('L3 Uplink Capability Required')),
						E('div', {}, _('Enable "L3 Fusion & br-lan Unicast" on the Overview & Topology tab (standalone or combined with L2 STB passthrough in Hybrid mode) so the router has an L3 IPTV interface.'))
					])
				]));
			}

			var msdRunning = bk.rtl9617c_msd && bk.rtl9617c_msd.running;
			var r2hRunning = bk.rtp2httpd && bk.rtp2httpd.running;
			var host = lanIp();
			var port = Number(px.port) || 5140;
			var isMsd = (px.backend === 'rtl9617c_msd');
			var tokParam = px.r2h_token ? ((isMsd ? '?token=' : '?r2h-token=') + encodeURIComponent(px.r2h_token)) : '';
			var playerUrl = 'http://' + host + ':' + port + (px.player_page_path || '/player') + tokParam;
			var statusUrl = 'http://' + host + ':' + port + (isMsd ? '/status' : (px.status_page_path || '/status')) + tokParam;
			var jsonUrl = 'http://' + host + ':' + port + '/status.json' + tokParam;

			var quickBtns = isMsd
				? [
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-primary', 'href': statusUrl, 'target': '_blank', 'rel': 'noopener' }, _('MSD Status Page')),
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-ghost', 'href': jsonUrl, 'target': '_blank', 'rel': 'noopener' }, 'JSON API')
				]
				: [
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-primary', 'href': playerUrl, 'target': '_blank', 'rel': 'noopener' }, _('Open Web Player')),
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-ghost', 'href': statusUrl, 'target': '_blank', 'rel': 'noopener' }, _('Proxy Status'))
				];

			nodes.push(E('div', { 'class': 'ri-kpi-grid' }, [
				E('div', { 'class': 'ri-kpi ' + (msdRunning ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'rtl9617c-iptv-msd'),
						E('span', { 'class': 'ri-pill ' + (msdRunning ? 'is-good' : (bk.rtl9617c_msd && bk.rtl9617c_msd.installed ? 'is-accent' : 'is-warn')) },
							msdRunning ? _('Running') : (bk.rtl9617c_msd && bk.rtl9617c_msd.installed ? _('Built-in') : _('Not Installed')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, msdRunning && msd ? iptv.fmtMbps(msd.total_kbps || 0) : (host + ':' + port)),
					E('div', { 'class': 'ri-kpi-sub' }, msdRunning && msd
						? (String(msd.active_channels || 0) + ' ' + _('ch') + ' · ' + String(msd.active_clients || 0) + ' ' + _('clients') + ' · ' + iptv.fmtDuration(msd.uptime || 0))
						: _('Built-in C11 Hub · FCC + RTSP + TS Precache'))
				]),
				E('div', { 'class': 'ri-kpi ' + (r2hRunning ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'rtp2httpd'),
						E('span', { 'class': 'ri-pill ' + (r2hRunning ? 'is-good' : (bk.rtp2httpd && bk.rtp2httpd.installed ? 'is-accent' : '')) },
							r2hRunning ? _('Running') : (bk.rtp2httpd && bk.rtp2httpd.installed ? _('Installed') : _('Not Installed')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, '/rtp/<group>:<port>'),
					E('div', { 'class': 'ri-kpi-sub' }, _('Supports FCC, RTSP, Zero-Copy, Web /player'))
				]),
				E('div', { 'class': 'ri-kpi ' + ((bk.msd_lite && bk.msd_lite.running) || (bk.udpxy && bk.udpxy.running) ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'msd_lite / udpxy'),
						E('span', { 'class': 'ri-pill ' + (((bk.msd_lite && bk.msd_lite.running) || (bk.udpxy && bk.udpxy.running)) ? 'is-good' : '') },
							(bk.msd_lite && bk.msd_lite.running) ? 'msd_lite' : ((bk.udpxy && bk.udpxy.running) ? 'udpxy' : _('Standby')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, '/udp/ · /rtp/'),
					E('div', { 'class': 'ri-kpi-sub' }, _('Optional third-party lightweight relays'))
				]),
				E('div', { 'class': 'ri-kpi is-info' }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, _('Quick Web Tools')),
						E('span', { 'class': 'ri-pill is-info' }, isMsd ? 'MSD' : (px.backend || 'Proxy'))
					]),
					E('div', { 'class': 'ri-actions', 'style': 'margin-top:6px' }, quickBtns),
					E('div', { 'class': 'ri-kpi-sub' }, isMsd ? _('Inspect live FCC bursts and active LAN clients') : _('Play channels directly in any LAN browser'))
				])
			]));

			dom.content(topHost, nodes);
		}

		function renderMsdLive() {
			var bk = state.backends || {};
			var msd = state.msd_status || null;
			var msdRunning = bk.rtl9617c_msd && bk.rtl9617c_msd.running;

			if (form.backend !== 'rtl9617c_msd' && !msdRunning) {
				dom.content(liveHost, []);
				return;
			}

			var chs = (msd && Array.isArray(msd.channels)) ? msd.channels : [];
			var clis = (msd && Array.isArray(msd.clients)) ? msd.clients : [];

			var chRows = chs.length ? chs.map(function(ch) {
				return E('tr', {}, [
					E('td', { 'class': 'ri-mono' }, ch.group || '-'),
					E('td', {}, msdModePill(ch.mode)),
					E('td', { 'class': 'ri-mono' }, String(ch.clients || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtMbps(ch.kbps || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(ch.bytes || 0))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, msdRunning ? _('No active channels streaming right now. Open a stream URL in any player to see FCC & bitrate telemetry.') : _('rtl9617c-iptv-msd is not running. Enable proxy and click Save & Apply Proxy below.')) ]) ];

			var cliRows = clis.length ? clis.map(function(c) {
				return E('tr', {}, [
					E('td', { 'class': 'ri-mono' }, c.ip || '-'),
					E('td', { 'class': 'ri-mono' }, c.stream || '-'),
					E('td', {}, c.type === 'rtsp'
						? E('span', { 'class': 'ri-pill is-accent' }, 'RTSP')
						: E('span', { 'class': 'ri-pill is-good' }, 'MCAST/FCC')),
					E('td', { 'class': 'ri-mono' }, iptv.fmtDuration(c.uptime || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(c.bytes || 0))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, _('No connected HTTP streaming clients.')) ]) ];

			var kvBar = msd ? E('div', { 'class': 'ri-kv-grid' }, [
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('Multicast / IGMP / FCC Interfaces')),
					E('div', { 'class': 'ri-kv-val' }, (msd.mcast_iface || 'any') + ' / ' + (msd.igmp_iface || 'any') + ' / ' + (msd.ucast_iface || 'any'))
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('Ring Buffer / TS Precache')),
					E('div', { 'class': 'ri-kv-val' }, String(msd.ring_kb || 0) + ' KiB / ' + String(msd.precache_kb || 0) + ' KiB')
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('Aggregate Throughput')),
					E('div', { 'class': 'ri-kv-val' }, iptv.fmtMbps(msd.total_kbps || 0))
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('Daemon PID / Uptime')),
					E('div', { 'class': 'ri-kv-val' }, 'PID ' + (msd.pid || '-') + ' · ' + iptv.fmtDuration(msd.uptime || 0))
				])
			]) : E('div');

			dom.content(liveHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('Live MSD Stream Hub & FCC Fast-Zap Telemetry')),
							E('p', { 'class': 'ri-card-desc' }, _('Real-time view of active multicast/FCC channel hubs, bitrate, and connected LAN viewers served by rtl9617c-iptv-msd.'))
						]),
						E('span', { 'class': 'ri-pill ' + (msdRunning ? 'is-good' : 'is-warn') },
							msdRunning ? (_('Live') + ' · ' + chs.length + ' ' + _('ch') + ' / ' + clis.length + ' ' + _('clients')) : _('Stopped'))
					]),
					kvBar,
					E('div', { 'class': 'ri-table-wrap', 'style': 'margin-bottom:14px' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('Channel Group')),
									E('th', {}, _('FCC / Delivery State')),
									E('th', {}, _('Clients')),
									E('th', {}, _('Bitrate')),
									E('th', {}, _('Transferred'))
								])
							]),
							E('tbody', {}, chRows)
						])
					]),
					E('div', { 'class': 'ri-table-wrap' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('Client IP')),
									E('th', {}, _('Stream Target')),
									E('th', {}, _('Type')),
									E('th', {}, _('Uptime')),
									E('th', {}, _('Transferred'))
								])
							]),
							E('tbody', {}, cliRows)
						])
					])
				])
			]);
		}

		function renderGen() {
			var effFcc = genState.fcc_srv.trim();
			var url = iptv.buildProxyUrl(lanIp(), form.port, genState.proto, genState.group_ip, genState.group_port, form.backend, form.r2h_token, effFcc);
			var fccAlias = (form.backend === 'rtl9617c_msd' && effFcc)
				? ('http://' + lanIp() + ':' + (Number(form.port) || 5140) + '/fcc/' + effFcc + '/' + genState.group_ip + ':' + genState.group_port +
				   (form.r2h_token ? ('?token=' + encodeURIComponent(form.r2h_token)) : ''))
				: '';

			var boxes = [
				E('div', { 'class': 'ri-url-box' }, [
					E('span', {}, url),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-primary',
						'click': function() { iptv.copyText(url, _('Stream URL copied to clipboard')); }
					}, _('Copy URL'))
				])
			];
			if (fccAlias) {
				boxes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-top:8px' }, [
					E('span', {}, _('FCC Path Alias') + ': ' + fccAlias),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-ghost',
						'click': function() { iptv.copyText(fccAlias, _('FCC stream URL copied to clipboard')); }
					}, _('Copy Alias'))
				]));
			}

			dom.content(genHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('Instant Unicast URL Generator')),
							E('p', { 'class': 'ri-card-desc' }, _('Convert any ISP multicast address (rtp:// or udp://) into a LAN HTTP unicast stream URL with optional Telecom/Unicom FCC fast-zap server.'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Source Protocol')),
							E('select', {
								'change': function(ev) { genState.proto = ev.target.value; renderGen(); }
							}, [
								E('option', { 'value': 'rtp', 'selected': genState.proto === 'rtp' ? 'selected' : null }, 'RTP (rtp://)'),
								E('option', { 'value': 'udp', 'selected': genState.proto === 'udp' ? 'selected' : null }, 'UDP (udp://)')
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Multicast Group IP')),
							E('input', {
								'type': 'text',
								'value': genState.group_ip,
								'placeholder': '239.45.3.209',
								'input': function(ev) { genState.group_ip = ev.target.value.trim(); renderGen(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Multicast UDP Port')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': genState.group_port,
								'placeholder': '5140',
								'input': function(ev) { genState.group_port = ev.target.value.trim(); renderGen(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC Server IP:Port (Optional)')),
							E('input', {
								'type': 'text',
								'value': genState.fcc_srv,
								'placeholder': '10.1.2.3:8027',
								'input': function(ev) { genState.fcc_srv = ev.target.value.trim(); renderGen(); }
							})
						])
					])
				].concat(boxes))
			]);
		}

		function renderForm() {
			var bk = state.backends || {};
			var cards = BACKENDS.map(function(b) {
				var info = bk[b.id] || {};
				var sel = form.backend === b.id;
				return E('button', {
					'type': 'button',
					'class': 'ri-mode-card' + (sel ? ' is-selected' : ''),
					'click': function() {
						form.backend = b.id;
						renderTop();
						renderMsdLive();
						renderForm();
						renderGen();
						renderChannels();
					}
				}, [
					E('div', { 'class': 'ri-mode-head' }, [
						E('span', { 'class': 'ri-mode-title' }, b.title),
						E('span', { 'class': 'ri-pill ' + (info.running ? 'is-good' : (info.installed ? 'is-accent' : 'is-warn')) },
							info.running ? _('Running') : (info.installed ? b.badge : _('Not Installed')))
					]),
					E('span', { 'class': 'ri-mode-desc' }, b.desc)
				]);
			});

			var extraFields = [];
			if (form.backend === 'rtl9617c_msd') {
				extraFields = [
					E('div', { 'class': 'ri-form-grid' }, [
						ifaceField(_('MSD Multicast Interface'),
							_('Multicast receive interface override. Leave Auto to follow the Overview IPTV uplink interface (pppoe-iptv for PPPoE); set this only to override it.'),
							'msd_mcast_iface', _('Auto (Overview IPTV uplink)')),
						ifaceField(_('MSD IGMP Interface'),
							_('IGMP join interface override. Leave Auto to use the same interface as multicast; set separately only when multicast and IGMP need different interfaces.'),
							'msd_igmp_iface', _('Auto (follow Multicast interface)')),
						ifaceField(_('MSD FCC/Unicast Interface'),
							_('FCC/unicast handshake interface override. Leave Auto to follow the Overview IPTV uplink interface (pppoe-iptv for PPPoE); set this only to override it.'),
							'msd_ucast_iface', _('Auto (Overview IPTV uplink)'))
					]),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.fcc_enabled ? 'checked' : null,
								'change': function(ev) { form.fcc_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('FCC Fast Channel Switching (Auto-opens UDP 32000-52063)'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.rtsp_enabled ? 'checked' : null,
								'change': function(ev) { form.rtsp_enabled = ev.target.checked; }
							}),
							E('span', {}, _('RTSP Timeshift / Playback (/rtsp/...)'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.drop_slow_clients !== false ? 'checked' : null,
								'change': function(ev) { form.drop_slow_clients = ev.target.checked; }
							}),
							E('span', {}, _('Drop Stalled / Slow Clients'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Buffer & Precache Profile')),
							E('select', {
								'change': function(ev) {
									form.profile = ev.target.value;
									if (form.profile === '4k_stable') {
										form.ring_buffer_kb = 4096;
										form.precache_kb = 512;
									} else if (form.profile === 'fast_zap') {
										form.ring_buffer_kb = 2048;
										form.precache_kb = 128;
									}
									renderForm();
								}
							}, [
								E('option', { 'value': '4k_stable', 'selected': form.profile === '4k_stable' ? 'selected' : null }, _('4K Stable (4 MiB Ring / 512 KiB Precache)')),
								E('option', { 'value': 'fast_zap', 'selected': form.profile === 'fast_zap' ? 'selected' : null }, _('Fast Zap (2 MiB Ring / 128 KiB Precache)')),
								E('option', { 'value': 'custom', 'selected': form.profile === 'custom' ? 'selected' : null }, _('Custom Ring & Precache'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Ring Buffer Size (KiB)')),
							E('input', {
								'type': 'number', 'min': '256', 'max': '32768',
								'value': String(form.ring_buffer_kb || 4096),
								'input': function(ev) {
									form.ring_buffer_kb = Number(ev.target.value) || 4096;
									form.profile = 'custom';
								}
							}),
							E('span', { 'class': 'ri-help' }, _('Per-channel shared ring buffer (auto-rounded to power of 2).'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('TS Alignment Precache Burst (KiB)')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '8192',
								'value': String(form.precache_kb != null ? form.precache_kb : 512),
								'input': function(ev) {
									form.precache_kb = Number(ev.target.value) || 0;
									form.profile = 'custom';
								}
							}),
							E('span', { 'class': 'ri-help' }, _('Initial 188B MPEG-TS 0x47-aligned burst sent to new clients.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Default FCC Server (IP:PORT)')),
							E('input', {
								'type': 'text',
								'value': form.default_fcc || '',
								'placeholder': '10.1.2.3:8027',
								'input': function(ev) {
									form.default_fcc = ev.target.value.trim();
									genState.fcc_srv = form.default_fcc;
									renderGen();
									renderChannels();
								}
							}),
							E('span', { 'class': 'ri-help' }, _('Used when client URL omits ?fcc=; falls back to multicast in 450ms if unreachable.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC Handshake Timeout (ms)')),
							E('input', {
								'type': 'number', 'min': '500', 'max': '15000',
								'value': String(form.fcc_timeout_ms || 4000),
								'input': function(ev) { form.fcc_timeout_ms = Number(ev.target.value) || 4000; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Multicast Rejoin Interval (sec)')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '86400',
								'value': String(form.mcast_rejoin_interval != null ? form.mcast_rejoin_interval : 30),
								'input': function(ev) { form.mcast_rejoin_interval = Number(ev.target.value) || 0; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Force Upstream IGMP Version')),
							E('select', {
								'change': function(ev) { form.igmp_version = Number(ev.target.value) || 0; }
							}, [
								E('option', { 'value': '0', 'selected': (!form.igmp_version || Number(form.igmp_version) === 0) ? 'selected' : null }, _('Auto (Kernel Default)')),
								E('option', { 'value': '2', 'selected': Number(form.igmp_version) === 2 ? 'selected' : null }, _('Force IGMPv2 (Recommended for Telecom/Unicom)')),
								E('option', { 'value': '3', 'selected': Number(form.igmp_version) === 3 ? 'selected' : null }, _('Force IGMPv3'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('CPU Core Affinity Mask')),
							E('select', {
								'change': function(ev) { form.bind_cpu = Number(ev.target.value) || 0; }
							}, [
								E('option', { 'value': '0', 'selected': (!form.bind_cpu || Number(form.bind_cpu) === 0) ? 'selected' : null }, _('Auto (OS Scheduler)')),
								E('option', { 'value': '1', 'selected': Number(form.bind_cpu) === 1 ? 'selected' : null }, 'CPU 0 (0x1)'),
								E('option', { 'value': '2', 'selected': Number(form.bind_cpu) === 2 ? 'selected' : null }, 'CPU 1 (0x2)'),
								E('option', { 'value': '4', 'selected': Number(form.bind_cpu) === 4 ? 'selected' : null }, 'CPU 2 (0x4)'),
								E('option', { 'value': '8', 'selected': Number(form.bind_cpu) === 8 ? 'selected' : null }, 'CPU 3 (0x8)'),
								E('option', { 'value': '12', 'selected': Number(form.bind_cpu) === 12 ? 'selected' : null }, 'CPU 2 + CPU 3 (0xc)')
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('RTSP User-Agent')),
							E('input', {
								'type': 'text',
								'value': form.rtsp_user_agent || 'Lavf/60.16.100',
								'placeholder': 'Lavf/60.16.100',
								'input': function(ev) { form.rtsp_user_agent = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Optional Access Token (?token=...)')),
							E('input', {
								'type': 'text',
								'value': form.r2h_token || '',
								'placeholder': _('Leave empty for open LAN access'),
								'input': function(ev) { form.r2h_token = ev.target.value; renderGen(); renderChannels(); }
							})
						])
					])
				];
			} else if (form.backend === 'rtp2httpd') {
				extraFields = [
					E('div', { 'class': 'ri-form-grid' }, [
						ifaceField(_('Multicast Interface'),
							_('Multicast receive interface override. Leave Auto to follow the IPTV L3 interface (pppoe-iptv for PPPoE).'),
							'r2h_mcast_iface', _('Auto (follow IPTV uplink)')),
						ifaceField(_('Unicast / FCC / RTSP Interface'),
							_('Unicast, FCC, and RTSP interface override. Leave Auto to follow the IPTV L3 interface.'),
							'r2h_ucast_iface', _('Auto (follow IPTV uplink)'))
					]),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.fcc_enabled ? 'checked' : null,
								'change': function(ev) { form.fcc_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('FCC Fast Channel Switching (Auto-adds fw4 UDP Rule)'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.zerocopy_on_send ? 'checked' : null,
								'change': function(ev) { form.zerocopy_on_send = ev.target.checked; }
							}),
							E('span', {}, _('MSG_ZEROCOPY Send'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.rtsp_enabled ? 'checked' : null,
								'change': function(ev) { form.rtsp_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('RTSP Timeshift / Playback'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.use_relative_path_in_m3u ? 'checked' : null,
								'change': function(ev) { form.use_relative_path_in_m3u = ev.target.checked; }
							}),
							E('span', {}, _('Relative URLs in Rewritten M3U'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Worker Processes (1-8)')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '8',
								'value': String(form.workers || 2),
								'input': function(ev) { form.workers = Number(ev.target.value) || 2; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC UDP Port Range')),
							E('input', {
								'type': 'text',
								'value': form.fcc_listen_port_range || '40000-40100',
								'placeholder': '40000-40100',
								'input': function(ev) { form.fcc_listen_port_range = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('Automatically opened inbound from iptv zone in fw4.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('UDP Receive Buffer (Bytes)')),
							E('input', {
								'type': 'number', 'min': '65536', 'max': '16777216',
								'value': String(form.udp_rcvbuf_size || 1048576),
								'input': function(ev) { form.udp_rcvbuf_size = Number(ev.target.value) || 1048576; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Multicast Rejoin Interval (sec)')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '86400',
								'value': String(form.mcast_rejoin_interval != null ? form.mcast_rejoin_interval : 30),
								'input': function(ev) { form.mcast_rejoin_interval = Number(ev.target.value) || 0; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Optional Access Token (r2h-token)')),
							E('input', {
								'type': 'text',
								'value': form.r2h_token || '',
								'placeholder': _('Leave empty for open LAN access'),
								'input': function(ev) { form.r2h_token = ev.target.value; renderGen(); renderChannels(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('External M3U Playlist URL')),
							E('input', {
								'type': 'text',
								'value': form.external_m3u || '',
								'placeholder': 'http://... or file:///etc/iptv.m3u',
								'input': function(ev) { form.external_m3u = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('rtp2httpd fetches, auto-rewrites, and serves this playlist to /player and /playlist.m3u.'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Web Player Path')),
							E('input', {
								'type': 'text',
								'value': form.player_page_path || '/player',
								'input': function(ev) { form.player_page_path = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Status Dashboard Path')),
							E('input', {
								'type': 'text',
								'value': form.status_page_path || '/status',
								'input': function(ev) { form.status_page_path = ev.target.value; }
							})
						])
					])
				];
			} else if (form.backend === 'udpxy') {
				extraFields = [
					E('div', { 'class': 'ri-form-grid' }, [
						ifaceField(_('Multicast Interface'),
							_('udpxy multicast source interface override. Leave Auto to follow the IPTV L3 interface (pppoe-iptv for PPPoE).'),
							'udpxy_mcast_iface', _('Auto (follow IPTV uplink)'))
					])
				];
			} else if (form.backend === 'msd_lite') {
				extraFields = [
					E('div', { 'class': 'ri-form-grid' }, [
						networkField(_('msd_lite Receive Network'),
							_('Logical network used by msd_lite for multicast receive. Leave Auto to follow the IPTV uplink network (iptv / iptv_mcast).'),
							'msd_lite_network', _('Auto (follow IPTV uplink network)'))
					])
				];
			}

			var saveBtn = E('button', {
				'type': 'button',
				'class': 'ri-btn ri-btn-primary',
				'disabled': busy ? 'disabled' : null,
				'click': function() {
					busy = true;
					renderForm();
					iptv.callSaveProxy(form).then(function(res) {
						busy = false;
						if (res && res.ok) {
							ui.addNotification(null, E('p', _('HTTP Unicast Proxy configuration saved and applied.')), 'info');
							if (res.warnings && res.warnings.length) {
								res.warnings.forEach(function(w) { ui.addNotification(null, E('p', w), 'warning'); });
							}
							return iptv.callStatus().then(function(st) {
								state = st;
								Object.assign(form, (st.config && st.config.http_proxy) || {});
								genState.fcc_srv = form.default_fcc || '';
								renderTop();
								renderMsdLive();
								renderForm();
								renderGen();
								renderChannels();
							});
						} else {
							ui.addNotification(null, E('p', (res && res.error) || _('Failed to save proxy settings.')), 'danger');
							renderForm();
						}
					}, function(err) {
						busy = false;
						ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						renderForm();
					});
				}
			}, busy ? _('Saving...') : _('Save & Apply Proxy'));

			dom.content(formHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('HTTP/TCP Unicast Proxy Engine')),
							E('p', { 'class': 'ri-card-desc' }, _('Converts ISP multicast RTP/UDP streams into reliable HTTP unicast streams ideal for Wi-Fi, Smart TVs, phones, and Apple TV.'))
						])
					]),
					E('div', { 'class': 'ri-mode-grid' }, cards),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.enabled ? 'checked' : null,
								'change': function(ev) { form.enabled = ev.target.checked; }
							}),
							E('span', {}, _('Enable HTTP/TCP Unicast Proxy'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.bind_lan_only ? 'checked' : null,
								'change': function(ev) { form.bind_lan_only = ev.target.checked; }
							}),
							E('span', {}, _('Bind LAN Interface Only (Recommended Security Guard)'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('HTTP Listen Port')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': String(form.port || 5140),
								'input': function(ev) { form.port = Number(ev.target.value) || 5140; renderGen(); renderChannels(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Max Concurrent Clients')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '128',
								'value': String(form.maxclients || 32),
								'input': function(ev) { form.maxclients = Number(ev.target.value) || 32; }
							})
						])
					])
				].concat(extraFields).concat([
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('By default, upstream multicast/IGMP/FCC interfaces follow the Overview IPTV uplink interface (pppoe-iptv for PPPoE); the explicit overrides above take precedence.')),
						E('div', { 'class': 'ri-actions' }, [ saveBtn ])
					])
				]))
			]);
		}

		function computeLocalPreview(rawText) {
			var parsed = iptv.parsePlaylistText(rawText, importState.default_category, 500);
			var existing = (state.config && state.config.channels) || [];
			var existingMap = {};
			for (var i = 0; i < existing.length; i++) {
				var e = existing[i];
				var k = (e.proto === 'udp' ? 'udp' : 'rtp') + '|' + e.group_ip + '|' + Number(e.group_port);
				existingMap[k] = true;
			}
			var toAdd = 0, toUpdate = 0, skipExisting = 0;
			var truncated = !!parsed.truncated;
			var cap = (importState.mode === 'replace') ? 500 : Math.max(0, 500 - existing.length);
			for (var j = 0; j < parsed.channels.length; j++) {
				var c = parsed.channels[j];
				var ck = c.proto + '|' + c.group_ip + '|' + c.group_port;
				if (importState.mode !== 'replace' && existingMap[ck]) {
					if (importState.mode === 'update')
						toUpdate++;
					else
						skipExisting++;
				} else {
					if (toAdd < cap)
						toAdd++;
					else
						truncated = true;
				}
			}
			importState.parsedChannels = parsed.channels;
			importState.preview = {
				format: parsed.format,
				parsed_count: parsed.parsed_count,
				to_add: toAdd,
				to_update: toUpdate,
				skipped_existing: skipExisting,
				skipped_non_mcast: parsed.skipped_non_mcast,
				skipped_invalid: parsed.skipped_invalid,
				duplicates_in_input: parsed.duplicates_in_input,
				categories: parsed.categories,
				truncated: truncated,
				preview: parsed.channels.slice(0, 50)
			};
		}

		function renderChannelName(ch) {
			return [ E('div', { 'class': 'ri-channel-name' }, [ E('strong', {}, ch.name) ]) ];
		}

		/* EPG 列：tvg-id / tvg-name；Logo 列：台标图片 */
		function renderEpgCell(ch) {
			if (!ch.tvg_id && !ch.tvg_name)
				return E('span', { 'class': 'ri-help' }, '-');
			return E('div', { 'class': 'ri-epg-cell' }, [
				ch.tvg_id ? E('div', { 'class': 'ri-mono' }, ch.tvg_id) : null,
				ch.tvg_name ? E('div', { 'class': 'ri-help' }, ch.tvg_name) : null
			]);
		}

		function renderLogoCell(ch) {
			var logo = iptv.validHttpLogo(ch.logo);
			if (!logo)
				return E('span', { 'class': 'ri-help' }, '-');
			return E('img', {
				'class': 'ri-channel-logo', 'src': logo, 'alt': '',
				'loading': 'lazy', 'referrerpolicy': 'no-referrer',
				'error': function(ev) { ev.target.replaceWith(E('span', { 'class': 'ri-help' }, '-')); }
			});
		}

		function renderImportPreview() {
			var pv = importState.preview;
			if (!pv) {
				dom.content(importPreviewHost, []);
				return;
			}
			var fmtLabel = (pv.format || 'plain').toUpperCase();
			var pills = [
				E('span', { 'class': 'ri-pill is-info' }, _('Format') + ': ' + fmtLabel),
				E('span', { 'class': 'ri-pill is-accent' }, _('Valid Multicast') + ': ' + String(pv.parsed_count || 0)),
				E('span', { 'class': 'ri-pill is-good' }, _('New') + ': ' + String(pv.to_add || 0))
			];
			if (pv.to_update > 0)
				pills.push(E('span', { 'class': 'ri-pill is-info' }, _('Update') + ': ' + String(pv.to_update)));
			if (pv.skipped_existing > 0)
				pills.push(E('span', { 'class': 'ri-pill' }, _('Skip Existing') + ': ' + String(pv.skipped_existing)));
			if (pv.skipped_non_mcast > 0)
				pills.push(E('span', { 'class': 'ri-pill is-warn' }, _('Non-Multicast Ignored') + ': ' + String(pv.skipped_non_mcast)));
			if (pv.duplicates_in_input > 0)
				pills.push(E('span', { 'class': 'ri-pill' }, _('Duplicates') + ': ' + String(pv.duplicates_in_input)));
			if (pv.skipped_invalid > 0)
				pills.push(E('span', { 'class': 'ri-pill is-warn' }, _('Invalid Lines') + ': ' + String(pv.skipped_invalid)));
			if (pv.truncated)
				pills.push(E('span', { 'class': 'ri-pill is-warn' }, _('Capped at 500 channels')));

			var sample = Array.isArray(pv.preview) ? pv.preview : [];
			var rows = sample.length ? sample.map(function(ch) {
				return E('tr', {}, [
					E('td', {}, renderChannelName(ch)),
					E('td', {}, renderEpgCell(ch)),
					E('td', {}, renderLogoCell(ch)),
					E('td', {}, ch.category || 'IPTV'),
					E('td', { 'class': 'ri-mono' }, (ch.proto || 'rtp') + '://' + ch.group_ip + ':' + ch.group_port),
					E('td', { 'class': 'ri-mono' }, ch.fcc || '-')
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('No valid IPv4 multicast channels (224.0.0.0/4) found in the playlist.')) ]) ];

			var nodes = [
				E('div', { 'class': 'ri-stat-row' }, pills),
				E('div', { 'class': 'ri-table-wrap ri-preview-table' }, [
					E('table', { 'class': 'ri-table' }, [
						E('thead', {}, [
							E('tr', {}, [
								E('th', {}, _('Name')),
								E('th', {}, _('EPG')),
								E('th', {}, _('Logo')),
								E('th', {}, _('Category')),
								E('th', {}, _('Source Multicast')),
								E('th', {}, _('Channel FCC'))
							])
						]),
						E('tbody', {}, rows)
					])
				])
			];
			if ((pv.parsed_count || 0) > sample.length) {
				nodes.push(E('div', { 'class': 'ri-help', 'style': 'margin-top:6px' },
					_('Showing first %d of %d parsed multicast channels.').format(sample.length, pv.parsed_count)));
			}
			dom.content(importPreviewHost, nodes);
		}

		function runBatchImport() {
			if (importState.busy)
				return;
			if (importTab === 'url') {
				var url = (importState.url || '').trim();
				if (!url) {
					ui.addNotification(null, E('p', _('Please enter a playlist URL (http:// or https://).')), 'warning');
					return;
				}
				if (importState.mode === 'replace' && !window.confirm(_('Replace all existing saved channels with the imported playlist?')))
					return;
				importState.busy = true;
				importState.progress = _('Fetching and importing remote playlist...');
				renderChannels();
				iptv.callImportChannels('', url, [], importState.mode, importState.default_category || 'IPTV', true).then(function(res) {
					importState.busy = false;
					importState.progress = '';
					if (res && res.ok) {
						importState.preview = null;
						importState.parsedChannels = null;
						importOpen = false;
						ui.addNotification(null, E('p',
							_('Batch import complete: %d added, %d updated, %d skipped (total %d saved).').format(
								res.added || 0, res.updated || 0, res.skipped_existing || 0, res.total_saved || 0)), 'info');
						return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
					} else {
						ui.addNotification(null, E('p', (res && res.error) || _('Failed to import playlist.')), 'danger');
						renderChannels();
					}
				}, function(err) {
					importState.busy = false;
					importState.progress = '';
					ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
					renderChannels();
				});
				return;
			}

			if (!importState.text || !importState.text.trim()) {
				ui.addNotification(null, E('p', _('Please upload a playlist file or paste channel list text first.')), 'warning');
				return;
			}
			computeLocalPreview(importState.text);
			var parsedList = importState.parsedChannels || [];
			if (parsedList.length === 0) {
				renderImportPreview();
				ui.addNotification(null, E('p', _('No valid IPv4 multicast channels (224.0.0.0/4) found to import.')), 'warning');
				return;
			}
			if (importState.mode === 'replace' && !window.confirm(_('Replace all existing saved channels with %d imported channels?').format(parsedList.length)))
				return;

			var chunks = iptv.chunkChannels(parsedList, 20000);
			importState.busy = true;
			importState.progress = _('Importing batch %d/%d...').format(1, chunks.length);
			renderChannels();

			var sumAdded = 0, sumUpdated = 0, sumSkipped = 0, finalTotal = 0;
			var idx = 0;
			function sendNext() {
				if (idx >= chunks.length) {
					importState.busy = false;
					importState.progress = '';
					importState.preview = null;
					importState.parsedChannels = null;
					importState.text = '';
					importState.fileName = '';
					importState.fileSize = 0;
					importOpen = false;
					ui.addNotification(null, E('p',
						_('Batch import complete: %d added, %d updated, %d skipped (total %d saved).').format(
							sumAdded, sumUpdated, sumSkipped, finalTotal)), 'info');
					return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
				}
				var chunkMode = (idx === 0) ? importState.mode : (importState.mode === 'replace' ? 'merge' : importState.mode);
				var isLast = (idx === chunks.length - 1);
				importState.progress = _('Importing batch %d/%d...').format(idx + 1, chunks.length);
				if (idx > 0)
					renderChannels();
				return iptv.callImportChannels('', '', chunks[idx], chunkMode, importState.default_category || 'IPTV', isLast).then(function(res) {
					if (!res || !res.ok)
						throw new Error((res && res.error) || _('Batch import failed'));
					sumAdded += (res.added || 0);
					sumUpdated += (res.updated || 0);
					sumSkipped += (res.skipped_existing || 0);
					finalTotal = (res.total_saved != null) ? res.total_saved : finalTotal;
					idx++;
					return sendNext();
				});
			}

			sendNext().catch(function(err) {
				importState.busy = false;
				importState.progress = '';
				ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
				iptv.callStatus().then(function(st) { state = st; renderChannels(); }).catch(function() { renderChannels(); });
			});
		}

		function renderChannelTable() {
			var channels = (state.config && state.config.channels) || [];
			var q = (chFilter.query || '').trim().toLowerCase();
			var cat = chFilter.category || '';
			var filtered = channels.filter(function(ch) {
				if (cat && (ch.category || 'IPTV') !== cat)
					return false;
				if (q) {
					var hay = [ ch.name, ch.tvg_id, ch.tvg_name, ch.category, ch.group_ip + ':' + ch.group_port, ch.fcc ].join(' ').toLowerCase();
					if (hay.indexOf(q) < 0)
						return false;
				}
				return true;
			});

			var rows = filtered.length ? filtered.map(function(ch) {
				var effFcc = ch.fcc || form.default_fcc;
				var httpUrl = iptv.buildProxyUrl(lanIp(), form.port, ch.proto, ch.group_ip, ch.group_port, form.backend, form.r2h_token, effFcc);
				var nameCell = renderChannelName(ch);
				/* 全部分类视图（含仅 1 个分组、tabs 隐藏时）在名称副行显示所属分组 */
				if (!cat)
					nameCell.push(E('div', { 'class': 'ri-help' }, ch.category || 'IPTV'));
				if (ch.fcc)
					nameCell.push(E('div', { 'class': 'ri-help ri-mono' }, 'FCC: ' + ch.fcc));
				return E('tr', {}, [
					E('td', {}, nameCell),
					E('td', {}, renderEpgCell(ch)),
					E('td', {}, renderLogoCell(ch)),
					E('td', { 'class': 'ri-mono' }, httpUrl),
					E('td', {}, E('div', { 'class': 'ri-actions' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'click': function() { iptv.copyText(httpUrl, _('Channel HTTP URL copied')); }
						}, _('Copy')),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-danger',
							'click': function() {
								iptv.callDeleteChannel(ch.id).then(function() {
									return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
								});
							}
						}, _('Delete'))
					]))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, channels.length
				? _('No channels match the current category or search filter.')
				: _('No saved channels yet. Use Batch Import or Add Channel above to manage your playlist.')) ]) ];

			dom.content(chTableHost, [
				E('div', { 'class': 'ri-table-wrap ri-scroll-table' }, [
					E('table', { 'class': 'ri-table' }, [
						E('thead', {}, [
							E('tr', {}, [
								E('th', {}, _('Name')),
								E('th', {}, _('EPG')),
								E('th', {}, _('Logo')),
								E('th', {}, _('HTTP Unicast URL')),
								E('th', {}, _('Actions'))
							])
						]),
						E('tbody', {}, rows)
					])
				])
			]);
		}

		function renderChannels() {
			var channels = (state.config && state.config.channels) || [];
			var host = lanIp();
			var port = Number(form.port) || 5140;
			var isMsd = (form.backend === 'rtl9617c_msd');
			var isR2h = (form.backend === 'rtp2httpd');
			var tokParam = form.r2h_token ? ((isMsd ? '?token=' : '?r2h-token=') + encodeURIComponent(form.r2h_token)) : '';

			var catCounts = Object.create(null);
			var catOrder = [];
			for (var i = 0; i < channels.length; i++) {
				var cName = channels[i].category || 'IPTV';
				if (!catCounts[cName]) {
					catCounts[cName] = 0;
					catOrder.push(cName);
				}
				catCounts[cName]++;
			}
			if (chFilter.category && !catCounts[chFilter.category])
				chFilter.category = '';

			var bodyNodes = [];

			/* Live LAN subscription URLs when saved channels exist */
			if (channels.length > 0 && (isMsd || isR2h)) {
				var subM3u = 'http://' + host + ':' + port + '/playlist.m3u' + tokParam;
				bodyNodes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-bottom:10px' }, [
					E('span', {}, _('LAN M3U Subscription') + ': ' + subM3u),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-ghost',
						'click': function() { iptv.copyText(subM3u, _('M3U subscription URL copied')); }
					}, _('Copy URL'))
				]));
				if (isMsd) {
					var subTxt = 'http://' + host + ':' + port + '/playlist.txt' + tokParam;
					bodyNodes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-bottom:14px' }, [
						E('span', {}, _('LAN TXT Subscription (DIYP)') + ': ' + subTxt),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'click': function() { iptv.copyText(subTxt, _('TXT subscription URL copied')); }
						}, _('Copy URL'))
					]));
				}
			}

			/* Collapsible Batch Import Drawer */
			if (importOpen) {
				var tabContent = null;
				if (importTab === 'file') {
					var fileInfo = importState.fileName
						? E('span', { 'class': 'ri-pill is-good' }, importState.fileName + ' (' + iptv.fmtBytes(importState.fileSize) + ')')
						: E('span', { 'class': 'ri-help' }, _('Supports .m3u, .m3u8, DIYP/TVBox .txt, and .csv (auto-detects UTF-8 / GBK).'));
					tabContent = E('div', { 'class': 'ri-file-row' }, [
						E('input', {
							'type': 'file',
							'accept': '.m3u,.m3u8,.txt,.csv,text/plain',
							'change': function(ev) {
								var file = ev.target.files && ev.target.files[0];
								if (!file)
									return;
								if (file.size > 4 * 1024 * 1024) {
									ui.addNotification(null, E('p', _('File exceeds 4 MiB limit.')), 'warning');
									return;
								}
								var reader = new FileReader();
								reader.onload = function() {
									importState.text = iptv.decodePlaylistBuffer(reader.result);
									importState.fileName = file.name;
									importState.fileSize = file.size;
									computeLocalPreview(importState.text);
									renderChannels();
								};
								reader.readAsArrayBuffer(file);
							}
						}),
						fileInfo
					]);
				} else if (importTab === 'paste') {
					tabContent = E('div', { 'class': 'ri-field', 'style': 'margin-bottom:12px' }, [
						E('label', {}, _('Paste M3U / DIYP TXT / udpxy / Multicast List')),
						E('textarea', {
							'rows': '7',
							'placeholder': '#EXTM3U\n#EXTINF:-1 tvg-id="1" tvg-name="CCTV1" tvg-logo="https://example.com/cctv1.png" group-title="央视",CCTV-1 4K\nrtp://239.45.3.209:5140?fcc=10.1.2.3:8027\n\nCCTV,#genre#\nCCTV-5,http://192.168.1.1:4022/rtp/239.45.3.210:5140',
							'input': function(ev) { importState.text = ev.target.value; }
						}, importState.text),
						E('span', { 'class': 'ri-help' }, _('Auto-extracts multicast groups from rtp://, udp://@, igmp://, udpxy/msd/rtp2httpd HTTP links, and per-channel ?fcc= servers. Non-multicast links are safely skipped.'))
					]);
				} else {
					tabContent = E('div', { 'class': 'ri-field', 'style': 'margin-bottom:12px' }, [
						E('label', {}, _('Remote Playlist URL (http:// or https://)')),
						E('input', {
							'type': 'text',
							'value': importState.url,
							'placeholder': 'https://example.com/iptv.m3u',
							'input': function(ev) { importState.url = ev.target.value; }
						}),
						E('span', { 'class': 'ri-help' }, _('Fetched directly by the router (15s timeout, up to 1 MiB). Supports M3U/M3U8, DIYP TXT, and CSV playlists.'))
					]);
				}

				bodyNodes.push(E('div', { 'class': 'ri-subpanel' }, [
					E('div', { 'class': 'ri-subpanel-head' }, [
						E('span', { 'class': 'ri-subpanel-title' }, _('Batch Import Channel Sources')),
						E('span', { 'class': 'ri-help' }, _('Up to 500 saved multicast channels · chunked upload safe for large files'))
					]),
					E('div', { 'class': 'ri-import-tabs' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-import-tab' + (importTab === 'file' ? ' is-active' : ''),
							'click': function() { importTab = 'file'; renderChannels(); }
						}, _('Upload File (.m3u / .txt)')),
						E('button', {
							'type': 'button',
							'class': 'ri-import-tab' + (importTab === 'paste' ? ' is-active' : ''),
							'click': function() { importTab = 'paste'; renderChannels(); }
						}, _('Paste Playlist Text')),
						E('button', {
							'type': 'button',
							'class': 'ri-import-tab' + (importTab === 'url' ? ' is-active' : ''),
							'click': function() { importTab = 'url'; renderChannels(); }
						}, _('Fetch from URL'))
					]),
					tabContent,
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Import Mode')),
							E('select', {
								'change': function(ev) {
									importState.mode = ev.target.value;
									if (importTab !== 'url' && importState.text.trim()) {
										computeLocalPreview(importState.text);
										renderImportPreview();
									}
								}
							}, [
								E('option', { 'value': 'merge', 'selected': importState.mode === 'merge' ? 'selected' : null }, _('Merge (Keep Existing, Skip Duplicates)')),
								E('option', { 'value': 'update', 'selected': importState.mode === 'update' ? 'selected' : null }, _('Merge & Update Matching Multicast')),
								E('option', { 'value': 'replace', 'selected': importState.mode === 'replace' ? 'selected' : null }, _('Replace All Saved Channels'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Fallback Category')),
							E('input', {
								'type': 'text',
								'value': importState.default_category,
								'placeholder': 'IPTV',
								'input': function(ev) { importState.default_category = ev.target.value; }
							})
						])
					]),
					E('div', { 'class': 'ri-actions' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'disabled': importState.busy ? 'disabled' : null,
							'click': function() {
								if (importTab === 'url') {
									var u = (importState.url || '').trim();
									if (!u) {
										ui.addNotification(null, E('p', _('Please enter a playlist URL (http:// or https://).')), 'warning');
										return;
									}
									importState.busy = true;
									importState.progress = _('Fetching playlist preview...');
									renderChannels();
									iptv.callPreviewImportChannels('', u, [], importState.mode, importState.default_category || 'IPTV').then(function(res) {
										importState.busy = false;
										importState.progress = '';
										if (res && res.ok) {
											importState.preview = res;
										} else {
											importState.preview = null;
											ui.addNotification(null, E('p', (res && res.error) || _('Failed to preview playlist URL.')), 'danger');
										}
										renderChannels();
									}, function(err) {
										importState.busy = false;
										importState.progress = '';
										ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
										renderChannels();
									});
								} else {
									if (!importState.text || !importState.text.trim()) {
										ui.addNotification(null, E('p', _('Please upload a playlist file or paste channel list text first.')), 'warning');
										return;
									}
									computeLocalPreview(importState.text);
									renderImportPreview();
								}
							}
						}, _('Parse & Preview')),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-primary',
							'disabled': importState.busy ? 'disabled' : null,
							'click': runBatchImport
						}, importState.busy ? (importState.progress || _('Importing...')) : _('Confirm Batch Import')),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'disabled': importState.busy ? 'disabled' : null,
							'click': function() { importOpen = false; renderChannels(); }
						}, _('Close'))
					]),
					importPreviewHost
				]));
			}

			/* Single-channel quick add */
			bodyNodes.push(E('div', { 'class': 'ri-form-grid' }, [
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Channel Name')),
					E('input', {
						'type': 'text',
						'value': newCh.name,
						'placeholder': 'CCTV-1 4K',
						'input': function(ev) { newCh.name = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Category')),
					E('input', {
						'type': 'text',
						'value': newCh.category,
						'placeholder': '4K / HD',
						'input': function(ev) { newCh.category = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Protocol')),
					E('select', {
						'change': function(ev) { newCh.proto = ev.target.value; }
					}, [
						E('option', { 'value': 'rtp', 'selected': newCh.proto === 'rtp' ? 'selected' : null }, 'RTP'),
						E('option', { 'value': 'udp', 'selected': newCh.proto === 'udp' ? 'selected' : null }, 'UDP')
					])
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Multicast Group IP')),
					E('input', {
						'type': 'text',
						'value': newCh.group_ip,
						'placeholder': '239.45.3.209',
						'input': function(ev) { newCh.group_ip = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Port')),
					E('input', {
						'type': 'number', 'min': '1', 'max': '65535',
						'value': newCh.group_port,
						'placeholder': '5140',
						'input': function(ev) { newCh.group_port = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Channel FCC (Optional)')),
					E('input', {
						'type': 'text',
						'value': newCh.fcc,
						'placeholder': '10.1.2.3:8027',
						'input': function(ev) { newCh.fcc = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('EPG ID (Optional)')),
					E('input', {
						'type': 'text',
						'value': newCh.tvg_id,
						'placeholder': '28',
						'input': function(ev) { newCh.tvg_id = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('EPG Name (Optional)')),
					E('input', {
						'type': 'text',
						'value': newCh.tvg_name,
						'placeholder': '浙江卫视4K',
						'input': function(ev) { newCh.tvg_name = ev.target.value; }
					})
				]),
				E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('Channel Logo URL (Optional)')),
					E('input', {
						'type': 'text',
						'value': newCh.logo,
						'placeholder': 'http://epg.51zmt.top:8000/tb1/ws/zhejiang.png',
						'input': function(ev) { newCh.logo = ev.target.value; }
					})
				])
			]));

			bodyNodes.push(E('div', { 'class': 'ri-actions', 'style': 'margin-bottom:14px' }, [
				E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-primary',
					'click': function() {
						iptv.callSaveChannel(newCh).then(function(res) {
							if (res && res.ok) {
								newCh = { name: '', category: newCh.category || 'IPTV', proto: newCh.proto, group_ip: '', group_port: '', fcc: '', tvg_id: '', tvg_name: '', logo: '' };
								ui.addNotification(null, E('p', _('Channel added.')), 'info');
								return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
							} else {
								ui.addNotification(null, E('p', (res && res.error) || _('Invalid channel details.')), 'danger');
							}
						}, function(err) {
							ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						});
					}
				}, _('Add Channel'))
			]));

			/* Filter & bulk-delete toolbar when channels exist */
			if (channels.length > 0) {
				var bulkBtns = [];
				if (chFilter.category) {
					bulkBtns.push(E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-danger',
						'click': function() {
							var targetCat = chFilter.category;
							if (!window.confirm(_('Delete all %d channels in category "%s"?').format(catCounts[targetCat] || 0, targetCat)))
								return;
							iptv.callClearChannels(targetCat).then(function(res) {
								chFilter.category = '';
								ui.addNotification(null, E('p', _('Removed %d channels from "%s".').format((res && res.removed) || 0, targetCat)), 'info');
								return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
							}, function(err) {
								ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
							});
						}
					}, _('Clear Category')));
				}
				bulkBtns.push(E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-danger',
					'click': function() {
						if (!window.confirm(_('Clear all %d saved channels?').format(channels.length)))
							return;
						iptv.callClearChannels('').then(function(res) {
							chFilter.category = '';
							chFilter.query = '';
							ui.addNotification(null, E('p', _('Cleared %d saved channels.').format((res && res.removed) || 0)), 'info');
							return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
						}, function(err) {
							ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						});
					}
				}, _('Clear All')));

				bodyNodes.push(E('div', { 'class': 'ri-toolbar' }, [
					E('div', { 'class': 'ri-toolbar-left' }, [
						E('input', {
							'type': 'text',
							'value': chFilter.query,
							'placeholder': _('Search channel name or multicast IP...'),
							'input': function(ev) { chFilter.query = ev.target.value; renderChannelTable(); }
						})
					]),
					E('div', { 'class': 'ri-actions' }, bulkBtns)
				]));

				/* 横向分组 tabs：多于 1 个分组才显示，紧跟在搜索框下方；单行可横向滚动避免多分组换行错位 */
				if (catOrder.length > 1) {
					var tabNodes = [
						E('li', { 'class': chFilter.category === '' ? 'active' : null }, [
							E('a', {
								'href': '#',
								'click': function(ev) { ev.preventDefault(); chFilter.category = ''; renderChannels(); }
							}, _('All Categories') + ' (' + channels.length + ')')
						])
					];
					catOrder.forEach(function(cn) {
						tabNodes.push(E('li', { 'class': chFilter.category === cn ? 'active' : null }, [
							E('a', {
								'href': '#',
								'click': function(ev) { ev.preventDefault(); chFilter.category = cn; renderChannels(); }
							}, cn + ' (' + catCounts[cn] + ')')
						]));
					});
					bodyNodes.push(E('ul', { 'class': 'tabs ri-category-tabs' }, tabNodes));
				}
			}

			bodyNodes.push(chTableHost);

			dom.content(chHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, [
								_('Saved Channels & Batch Import'),
								' ',
								E('span', { 'class': 'ri-pill ' + (channels.length > 0 ? 'is-accent' : '') }, String(channels.length) + ' / 500')
							]),
							E('p', { 'class': 'ri-card-desc' }, _('Batch import M3U/M3U8, DIYP TXT, CSV, or udpxy playlists, subscribe over LAN, and export HTTP Unicast or Raw Multicast lists.'))
						]),
						E('div', { 'class': 'ri-actions' }, [
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-primary',
								'click': function() { importOpen = !importOpen; renderChannels(); }
							}, importOpen ? _('Hide Batch Import') : _('Batch Import')),
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-ghost',
								'click': function() {
									iptv.callExportM3u('http', 'm3u').then(function(r) {
										if (r && r.content)
											iptv.downloadText('rtl9617c-iptv-http.m3u', r.content, 'audio/x-mpegurl;charset=utf-8');
									});
								}
							}, _('Export HTTP .m3u')),
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-ghost',
								'click': function() {
									iptv.callExportM3u('http', 'txt').then(function(r) {
										if (r && r.content != null)
											iptv.downloadText('rtl9617c-iptv-http.txt', r.content, 'text/plain;charset=utf-8');
									});
								}
							}, _('Export HTTP .txt')),
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-ghost',
								'click': function() {
									iptv.callExportM3u('mcast', 'm3u').then(function(r) {
										if (r && r.content)
											iptv.downloadText('rtl9617c-iptv-multicast.m3u', r.content, 'audio/x-mpegurl;charset=utf-8');
									});
								}
							}, _('Export Multicast .m3u'))
						])
					])
				].concat(bodyNodes))
			]);

			if (importOpen)
				renderImportPreview();
			renderChannelTable();
		}

		renderTop();
		renderMsdLive();
		renderForm();
		renderGen();
		renderChannels();

		poll.add(function() {
			return iptv.callStatus().then(function(st) {
				if (st && st.config) {
					state = st;
					renderTop();
					renderMsdLive();
				}
			}).catch(function() {});
		}, 5);

		return E('div', { 'class': 'rtliptv' }, [
			E('div', { 'class': 'ri-header' }, [
				E('div', {}, [
					E('div', { 'class': 'ri-eyebrow' }, ((state && state.soc) || 'RTL9617C') + ' · IPTV v2 · Scheme A'),
					E('h2', {}, _('HTTP/TCP Unicast Proxy & Channels')),
					E('p', { 'class': 'ri-subtitle' }, _('Full-featured HTTP unicast delivery for Wi-Fi, Smart TVs, phones, and browsers using built-in rtl9617c-iptv-msd (FCC + RTSP) or rtp2httpd / msd_lite / udpxy.'))
				])
			]),
			topHost,
			liveHost,
			formHost,
			genHost,
			chHost
		]);
	}
});
