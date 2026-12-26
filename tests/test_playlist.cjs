const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname,
	'../htdocs/luci-static/resources/rtl9617c-iptv-v2/common.js'), 'utf8');
const iptv = new Function('rpc', 'baseclass', source)(
	{ declare: () => () => {} }, { extend: (exports) => exports });

const parsed = iptv.parsePlaylistText([
	'\uFEFF#EXTM3U',
	'#EXTINF:-1 tvg-id="1" tvg-name="CCTV1" tvg-logo="http://epg.51zmt.top:8000/tb1/CCTV/CCTV1.png" group-title="央视",CCTV1-HD',
	'http://192.168.99.1:7777/rtp/239.254.96.96:8550',
	'#EXTINF:-1 TVG-ID = "02" tvg-name="CCTV2" tvg-logo="http://epg.51zmt.top:8000/tb1/CCTV/CCTV2.png" group-title="央视,高清",CCTV2-HD,备用',
	'http://192.168.99.1:7777/rtp/239.69.1.102:10250',
	'#EXTINF:-1 tvg-name="Sports" tvg-logo="javascript:alert(1)",',
	'#EXTGRP:体育',
	'udp://239.69.1.103:10250'
].join('\r\n'));

assert.equal(parsed.format, 'm3u');
assert.deepEqual(parsed.categories, ['央视', '央视,高清', '体育']);
assert.deepEqual(parsed.channels, [
	{ name: 'CCTV1-HD', category: '央视', proto: 'rtp', group_ip: '239.254.96.96', group_port: 8550,
		tvg_id: '1', tvg_name: 'CCTV1', logo: 'http://epg.51zmt.top:8000/tb1/CCTV/CCTV1.png' },
	{ name: 'CCTV2-HD,备用', category: '央视,高清', proto: 'rtp', group_ip: '239.69.1.102', group_port: 10250,
		tvg_id: '02', tvg_name: 'CCTV2', logo: 'http://epg.51zmt.top:8000/tb1/CCTV/CCTV2.png' },
	{ name: 'Sports', category: '体育', proto: 'udp', group_ip: '239.69.1.103', group_port: 10250, tvg_name: 'Sports' }
]);
assert.deepEqual(iptv.chunkChannels(parsed.channels, 250).flat(), parsed.channels);
console.log('LuCI M3U parser: PASS');
