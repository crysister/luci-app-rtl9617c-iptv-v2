'use strict';
'require baseclass';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'status'
});

var callGetNeighbors = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'get_neighbors'
});

var callExportM3u = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'export_m3u',
	params: [ 'mode', 'format' ]
});

var callPreviewImportChannels = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'preview_import_channels',
	params: [ 'content', 'url', 'channels', 'mode', 'default_category' ],
	reject: true
});

var callPreviewOpt60 = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'preview_opt60',
	params: [ 'uplink' ]
});

var callApply = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'apply',
	params: [ 'uplink', 'http_proxy', 'hw_m2u' ],
	reject: true
});

var callSaveProxy = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_proxy',
	params: [ 'http_proxy' ],
	reject: true
});

var callSaveM2uConfig = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_m2u_config',
	params: [ 'hw_m2u' ],
	reject: true
});

var callSaveM2uRule = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_m2u_rule',
	params: [ 'rule' ],
	reject: true
});

var callDeleteM2uRule = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'delete_m2u_rule',
	params: [ 'id' ],
	reject: true
});

var callSaveChannel = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_channel',
	params: [ 'channel' ],
	reject: true
});

var callDeleteChannel = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'delete_channel',
	params: [ 'id' ],
	reject: true
});

var callImportChannels = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'import_channels',
	params: [ 'content', 'url', 'channels', 'mode', 'default_category', 'finalize' ],
	reject: true
});

var callClearChannels = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'clear_channels',
	params: [ 'category' ],
	reject: true
});

var callImportV1 = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'import_v1',
	reject: true
});

var callDisableAll = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'disable_all',
	reject: true
});

function ensureCss() {
	if (document.getElementById('rtl9617c-iptv-v2-css'))
		return;
	var link = document.createElement('link');
	link.id = 'rtl9617c-iptv-v2-css';
	link.rel = 'stylesheet';
	link.href = L.resource('rtl9617c-iptv-v2/iptv-v2.css') + '?v=20261226a';
	document.head.appendChild(link);
}

function fmtBytes(n) {
	var v = Number(n) || 0;
	if (v < 1024)
		return v + ' B';
	if (v < 1048576)
		return (v / 1024).toFixed(1) + ' KiB';
	if (v < 1073741824)
		return (v / 1048576).toFixed(2) + ' MiB';
	return (v / 1073741824).toFixed(2) + ' GiB';
}

function fmtCount(n) {
	var v = Number(n) || 0;
	if (v >= 1000000000)
		return (v / 1000000000).toFixed(2) + 'G';
	if (v >= 1000000)
		return (v / 1000000).toFixed(2) + 'M';
	if (v >= 1000)
		return (v / 1000).toFixed(1) + 'K';
	return String(v);
}

function fmtMbps(kbps) {
	var v = Number(kbps) || 0;
	if (v >= 1000)
		return (v / 1000).toFixed(2) + ' Mbps';
	return v + ' kbps';
}

function fmtDuration(sec) {
	var s = Math.max(0, Math.floor(Number(sec) || 0));
	var h = Math.floor(s / 3600);
	var m = Math.floor((s % 3600) / 60);
	var r = s % 60;
	if (h > 0)
		return h + 'h ' + m + 'm';
	if (m > 0)
		return m + 'm ' + r + 's';
	return r + 's';
}

function copyText(text, label) {
	if (!text)
		return;
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(text).then(function() {
			ui.addNotification(null, E('p', label || _('Copied to clipboard')), 'info');
		}, function() {
			fallbackCopy(text, label);
		});
	} else {
		fallbackCopy(text, label);
	}
}

function fallbackCopy(text, label) {
	var ta = document.createElement('textarea');
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	try {
		document.execCommand('copy');
		ui.addNotification(null, E('p', label || _('Copied to clipboard')), 'info');
	} catch (e) {
		ui.addNotification(null, E('p', _('Copy failed; please copy manually.')), 'warning');
	}
	document.body.removeChild(ta);
}

function downloadText(filename, content, mime) {
	var blob = new Blob([content], { type: mime || 'audio/x-mpegurl;charset=utf-8' });
	var url = URL.createObjectURL(blob);
	var a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

function decodePlaylistBuffer(buf) {
	var bytes = new Uint8Array(buf);
	if (typeof TextDecoder === 'function') {
		try {
			return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		} catch (e) {
			var fallbacks = ['gb18030', 'gbk', 'utf-8'];
			for (var i = 0; i < fallbacks.length; i++) {
				try {
					return new TextDecoder(fallbacks[i]).decode(bytes);
				} catch (e2) {}
			}
		}
	}
	var out = '';
	for (var j = 0; j < bytes.length; j++)
		out += String.fromCharCode(bytes[j]);
	return out;
}

function validMcastIpv4(ip) {
	if (!ip || typeof ip !== 'string')
		return false;
	var parts = ip.split('.');
	if (parts.length !== 4)
		return false;
	for (var i = 0; i < 4; i++) {
		if (!/^(0|[1-9][0-9]{0,2})$/.test(parts[i]))
			return false;
		var v = Number(parts[i]);
		if (v < 0 || v > 255)
			return false;
	}
	var o0 = Number(parts[0]);
	return o0 >= 224 && o0 <= 239;
}

function validUnicastIpv4(ip) {
	if (!ip || typeof ip !== 'string')
		return false;
	var parts = ip.split('.');
	if (parts.length !== 4)
		return false;
	for (var i = 0; i < 4; i++) {
		if (!/^(0|[1-9][0-9]{0,2})$/.test(parts[i]))
			return false;
		var v = Number(parts[i]);
		if (v < 0 || v > 255)
			return false;
	}
	var o0 = Number(parts[0]);
	if (o0 === 0 || o0 === 127 || o0 >= 224)
		return false;
	return !(o0 === 255 && parts[1] === '255' && parts[2] === '255' && parts[3] === '255');
}

function validPort(p) {
	if (!/^[0-9]{1,5}$/.test(String(p || '')))
		return null;
	var n = Number(p);
	return (n >= 1 && n <= 65535) ? n : null;
}

function validIpPort(s) {
	var v = String(s || '').trim();
	if (!v)
		return '';
	var m = v.match(/^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):([0-9]+)$/);
	if (!m)
		return null;
	var p = validPort(m[2]);
	if (!p || !validUnicastIpv4(m[1]))
		return null;
	return m[1] + ':' + p;
}

function validHttpLogo(s) {
	var v = String(s || '').trim();
	if (!v || v.length > 256)
		return '';
	return /^https?:\/\/[^\s"'<>`\\]+$/i.test(v) ? v : '';
}

function parseMcastSourceUrl(rawUrl) {
	var s = String(rawUrl || '').trim();
	if (!s)
		return null;
	var dIdx = s.indexOf('$');
	if (dIdx >= 0)
		s = s.slice(0, dIdx).trim();
	if (!s)
		return null;

	var qIdx = s.indexOf('?');
	var query = qIdx >= 0 ? s.slice(qIdx + 1) : '';
	var base = qIdx >= 0 ? s.slice(0, qIdx) : s;

	var fcc = '';
	if (query) {
		var fm = query.match(/(?:^|&)fcc=([^&]+)/i);
		if (fm) {
			var fv = fm[1].replace(/%3a/gi, ':').replace(/%2f/gi, '/');
			var vf = validIpPort(fv);
			if (vf)
				fcc = vf;
		}
	}

	var proto = null, ip = null, portS = null, m;
	m = base.match(/^(rtp|udp|igmp):\/\/@?([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):([0-9]+)\/?$/i);
	if (m) {
		proto = (m[1].toLowerCase() === 'udp') ? 'udp' : 'rtp';
		ip = m[2];
		portS = m[3];
	} else {
		m = base.match(/^https?:\/\/[^\/]+.*\/fcc\/([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+:[0-9]+)\/@?([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):([0-9]+)\/?$/i);
		if (m) {
			proto = 'rtp';
			if (!fcc) {
				var vf2 = validIpPort(m[1]);
				if (vf2)
					fcc = vf2;
			}
			ip = m[2];
			portS = m[3];
		} else {
			m = base.match(/^https?:\/\/[^\/]+.*\/(rtp|udp)\/@?([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):([0-9]+)\/?$/i);
			if (m) {
				proto = m[1].toLowerCase();
				ip = m[2];
				portS = m[3];
			} else {
				m = base.match(/^@?([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+):([0-9]+)$/);
				if (m) {
					proto = 'rtp';
					ip = m[1];
					portS = m[2];
				}
			}
		}
	}

	var port = validPort(portS);
	if (!proto || !validMcastIpv4(ip) || !port)
		return null;
	return { proto: proto, group_ip: ip, group_port: port, fcc: fcc };
}

function parseExtinfLine(line) {
	var rest = line.slice(8).trim();
	var inQ = false, splitAt = -1;
	for (var i = 0; i < rest.length; i++) {
		var c = rest.charAt(i);
		if (c === '"')
			inQ = !inQ;
		else if (c === ',' && !inQ) {
			splitAt = i;
			break;
		}
	}
	var meta = splitAt >= 0 ? rest.slice(0, splitAt) : rest;
	var title = splitAt >= 0 ? rest.slice(splitAt + 1).trim() : '';
	var attrs = Object.create(null);
	var attrRe = /[ \t]+([a-z0-9_-]+)[ \t]*=[ \t]*"([^"]*)"/gi;
	var attr;
	while ((attr = attrRe.exec(meta)))
		attrs[attr[1].toLowerCase()] = attr[2].trim();
	return {
		name: title || attrs['tvg-name'] || '',
		category: attrs['group-title'] || '',
		tvg_id: attrs['tvg-id'] || '',
		tvg_name: attrs['tvg-name'] || '',
		logo: attrs['tvg-logo'] || ''
	};
}

function parseMultiSourceMcast(rhs) {
	var parts = String(rhs || '').split('#');
	var sawScheme = false;
	for (var i = 0; i < parts.length; i++) {
		var cand = parts[i].trim();
		if (!cand)
			continue;
		var parsed = parseMcastSourceUrl(cand);
		if (parsed)
			return { found: parsed, sawScheme: true };
		if (/^[a-z][a-z0-9+.-]*:\/\//i.test(cand))
			sawScheme = true;
	}
	return { found: null, sawScheme: sawScheme };
}

function parsePlaylistText(rawText, defaultCategory, maxChannels) {
	var defCat = String(defaultCategory || 'IPTV').replace(/[\r\n"]/g, ' ').trim().slice(0, 32) || 'IPTV';
	var cap = Number(maxChannels) || 500;
	var txt = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

	var channels = [];
	var categories = [];
	var seenCat = Object.create(null);
	var seenKey = {};
	var curGroup = defCat;
	var pendingExtinf = null;
	var pendingExtgrp = '';
	var sawM3u = false, sawTxt = false, sawCsv = false;
	var skippedNonMcast = 0, skippedInvalid = 0, duplicates = 0, truncated = false;

	function pushCh(nameRaw, catRaw, src, metadata) {
		var key = src.proto + '|' + src.group_ip + '|' + src.group_port;
		if (seenKey[key]) {
			duplicates++;
			return;
		}
		if (channels.length >= cap) {
			truncated = true;
			return;
		}
		seenKey[key] = true;
		var cleanName = String(nameRaw || '').replace(/[\r\n]/g, ' ').trim().slice(0, 64) || (src.group_ip + ':' + src.group_port);
		var cleanCat = String(catRaw || '').replace(/[\r\n"]/g, ' ').trim().slice(0, 32) || defCat;
		var cleanFcc = validIpPort(src.fcc || '') || '';
		if (!seenCat[cleanCat]) {
			seenCat[cleanCat] = true;
			categories.push(cleanCat);
		}
		var item = {
			name: cleanName,
			category: cleanCat,
			proto: src.proto,
			group_ip: src.group_ip,
			group_port: src.group_port
		};
		if (cleanFcc) item.fcc = cleanFcc;
		if (metadata) {
			var logo = validHttpLogo(metadata.logo);
			if (logo) item.logo = logo;
			if (metadata.tvg_id) item.tvg_id = metadata.tvg_id.slice(0, 128);
			if (metadata.tvg_name) item.tvg_name = metadata.tvg_name.slice(0, 128);
		}
		channels.push(item);
	}

	var lines = txt.split('\n');
	for (var i = 0; i < lines.length; i++) {
		var line = lines[i].trim();
		if (!line)
			continue;
		if (/^#EXTM3U\b/i.test(line)) {
			sawM3u = true;
			continue;
		}
		if (/^#EXTINF:/i.test(line)) {
			sawM3u = true;
			pendingExtinf = parseExtinfLine(line);
			continue;
		}
		if (/^#EXTGRP:/i.test(line)) {
			sawM3u = true;
			pendingExtgrp = line.slice(8).trim();
			continue;
		}
		if (line.charAt(0) === '#' || line.slice(0, 2) === '//')
			continue;

		if (pendingExtinf) {
			var mr = parseMultiSourceMcast(line);
			if (mr.found) {
				var cat = pendingExtinf.category || pendingExtgrp || defCat;
				pushCh(pendingExtinf.name, cat, mr.found, pendingExtinf);
			} else if (mr.sawScheme) {
				skippedNonMcast++;
			} else {
				skippedInvalid++;
			}
			pendingExtinf = null;
			pendingExtgrp = '';
			continue;
		}

		var gm = line.match(/^(.+?)[,\uFF0C]\s*#genre#\s*$/i);
		if (gm) {
			sawTxt = true;
			curGroup = gm[1].replace(/[\r\n"]/g, ' ').trim().slice(0, 32) || defCat;
			continue;
		}

		if (/^name\s*,\s*category\s*,/i.test(line)) {
			sawCsv = true;
			continue;
		}

		if (/^(?:https?|rtp|udp|igmp):\/\//i.test(line) || /^@?[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+:[0-9]+/.test(line)) {
			var mrBare = parseMultiSourceMcast(line);
			if (mrBare.found)
				pushCh('', curGroup, mrBare.found);
			else if (mrBare.sawScheme)
				skippedNonMcast++;
			else
				skippedInvalid++;
			continue;
		}

		var cols = line.split(',');
		if ((cols.length === 5 || cols.length === 6) &&
		    /^(rtp|udp|igmp)$/i.test(cols[2].trim()) &&
		    validMcastIpv4(cols[3].trim()) &&
		    validPort(cols[4].trim())) {
			sawCsv = true;
			var cFcc = cols.length === 6 ? (validIpPort(cols[5].trim()) || '') : '';
			pushCh(cols[0], cols[1], {
				proto: cols[2].trim().toLowerCase() === 'udp' ? 'udp' : 'rtp',
				group_ip: cols[3].trim(),
				group_port: validPort(cols[4].trim()),
				fcc: cFcc
			});
			continue;
		}
		if (cols.length === 3) {
			var mr3 = parseMultiSourceMcast(cols[2].trim());
			if (mr3.found) {
				sawCsv = true;
				pushCh(cols[0], cols[1], mr3.found);
				continue;
			}
		}

		var cPos = line.indexOf(',');
		var fcPos = line.indexOf('\uFF0C');
		var sepPos = -1;
		if (cPos >= 0 && (fcPos < 0 || cPos < fcPos))
			sepPos = cPos;
		else if (fcPos >= 0)
			sepPos = fcPos;
		if (sepPos > 0) {
			var chName = line.slice(0, sepPos).trim();
			var rhs = line.slice(sepPos + 1).trim();
			var mrTxt = parseMultiSourceMcast(rhs);
			if (mrTxt.found) {
				sawTxt = true;
				pushCh(chName, curGroup, mrTxt.found);
			} else if (mrTxt.sawScheme) {
				sawTxt = true;
				skippedNonMcast++;
			} else {
				skippedInvalid++;
			}
			continue;
		}

		skippedInvalid++;
	}

	var fmtCnt = (sawM3u ? 1 : 0) + (sawTxt ? 1 : 0) + (sawCsv ? 1 : 0);
	var fmt = fmtCnt > 1 ? 'mixed' : (sawM3u ? 'm3u' : (sawTxt ? 'txt' : (sawCsv ? 'csv' : 'plain')));

	return {
		ok: true,
		format: fmt,
		channels: channels,
		categories: categories,
		parsed_count: channels.length,
		skipped_non_mcast: skippedNonMcast,
		skipped_invalid: skippedInvalid,
		duplicates_in_input: duplicates,
		truncated: truncated
	};
}

function chunkChannels(channels, maxBytes) {
	var limit = Number(maxBytes) || 20000;
	var chunks = [];
	var cur = [];
	var curBytes = 2;
	for (var i = 0; i < (channels || []).length; i++) {
		var item = channels[i];
		var itemBytes = JSON.stringify(item).length + 1;
		if (cur.length > 0 && curBytes + itemBytes > limit) {
			chunks.push(cur);
			cur = [];
			curBytes = 2;
		}
		cur.push(item);
		curBytes += itemBytes;
	}
	if (cur.length > 0)
		chunks.push(cur);
	return chunks;
}

function buildProxyUrl(host, port, proto, groupIp, groupPort, backend, token, fccSrv) {
	var h = host || '192.168.1.1';
	var p = Number(port) || 5140;
	var sch = (proto === 'udp') ? 'udp' : 'rtp';
	var pfx = (backend === 'msd_lite') ? '/udp' : ('/' + sch);
	var u = 'http://' + h + ':' + p + pfx + '/' + groupIp + ':' + groupPort;
	var qs = [];
	var fcc = (fccSrv || '').trim();
	if (fcc && (backend === 'rtl9617c_msd' || backend === 'rtp2httpd'))
		qs.push('fcc=' + fcc);
	if (token && (backend === 'rtp2httpd' || backend === 'rtl9617c_msd'))
		qs.push((backend === 'rtl9617c_msd' ? 'token=' : 'r2h-token=') + encodeURIComponent(token));
	if (qs.length)
		u += '?' + qs.join('&');
	return u;
}

function ldpidLabel(ldpid, portMap) {
	var n = Number(ldpid);
	if (n === 25)
		return 'L3FE Auto (0x19)';
	if (portMap && typeof portMap === 'object') {
		var keys = Object.keys(portMap).sort();
		for (var i = 0; i < keys.length; i++) {
			if (Number(portMap[keys[i]]) === n)
				return keys[i] + ' (LDPID ' + n + ')';
		}
	}
	if (n === 6)
		return '2.5G LAN (LDPID 6)';
	if (n >= 0 && n <= 3)
		return 'lan' + (n + 1) + ' (LDPID ' + n + ')';
	return 'LDPID ' + n;
}

return baseclass.extend({
	callStatus: callStatus,
	callGetNeighbors: callGetNeighbors,
	callExportM3u: callExportM3u,
	callPreviewImportChannels: callPreviewImportChannels,
	callPreviewOpt60: callPreviewOpt60,
	callApply: callApply,
	callSaveProxy: callSaveProxy,
	callSaveM2uConfig: callSaveM2uConfig,
	callSaveM2uRule: callSaveM2uRule,
	callDeleteM2uRule: callDeleteM2uRule,
	callSaveChannel: callSaveChannel,
	callDeleteChannel: callDeleteChannel,
	callImportChannels: callImportChannels,
	callClearChannels: callClearChannels,
	callImportV1: callImportV1,
	callDisableAll: callDisableAll,
	ensureCss: ensureCss,
	fmtBytes: fmtBytes,
	fmtCount: fmtCount,
	fmtMbps: fmtMbps,
	fmtDuration: fmtDuration,
	copyText: copyText,
	downloadText: downloadText,
	decodePlaylistBuffer: decodePlaylistBuffer,
	parseMcastSourceUrl: parseMcastSourceUrl,
	parsePlaylistText: parsePlaylistText,
	validHttpLogo: validHttpLogo,
	chunkChannels: chunkChannels,
	buildProxyUrl: buildProxyUrl,
	ldpidLabel: ldpidLabel
});
