/* SPDX-License-Identifier: GPL-2.0-or-later */
/*
 * rtl9617c-iptv-m2u-joiner — Lightweight 0% CPU IGMPv2/v3 group membership keeper
 * for RTL9617C PE 0-CPU Hardware Multicast-to-Unicast (M2U).
 *
 * Keeps IP_ADD_MEMBERSHIP active on the IPTV multicast uplink interface so the
 * upstream OLT continuously forwards subscribed multicast groups down the PON
 * fiber while L3FE CLS TCAM redirects the incoming UDP/RTP data frames straight
 * into PE0/PE1 (LDPID 0x14/0x15) before they ever reach ARM CPU.
 *
 * Periodic refreshes emit unsolicited raw IGMPv2/v3 Membership Reports without
 * leaving the kernel group (preventing fast-leave drop windows on upstream
 * OLTs), and cleanly drop stale memberships if the interface is recreated.
 */

#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <net/if.h>
#include <netinet/in.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#define MAX_GROUPS 32

static volatile sig_atomic_t g_stop = 0;

static void handle_signal(int sig)
{
	(void)sig;
	g_stop = 1;
}

static uint64_t mono_ms(void)
{
	struct timespec ts;

	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000L);
}

static bool is_ipv4_mcast(struct in_addr a)
{
	uint32_t h = ntohl(a.s_addr);

	return (h & 0xf0000000U) == 0xe0000000U && h >= 0xe0000100U;
}

static uint16_t igmp_checksum(const void *data, size_t len)
{
	const uint8_t *p = (const uint8_t *)data;
	uint32_t sum = 0;

	while (len > 1) {
		sum += ((uint32_t)p[0] << 8) | (uint32_t)p[1];
		p += 2;
		len -= 2;
	}
	if (len == 1)
		sum += (uint32_t)p[0] << 8;
	while (sum >> 16)
		sum = (sum & 0xffffU) + (sum >> 16);
	return htons((uint16_t)~sum);
}

static int read_forced_igmp_version(const char *ifname)
{
	if (!ifname || !*ifname)
		return 0;
	char path[128];
	snprintf(path, sizeof(path), "/proc/sys/net/ipv4/conf/%s/force_igmp_version", ifname);
	FILE *f = fopen(path, "r");
	if (!f)
		return 0;
	int ver = 0;
	if (fscanf(f, "%d", &ver) != 1)
		ver = 0;
	fclose(f);
	return (ver == 2 || ver == 3) ? ver : 0;
}

static int send_igmp_reports(const char *ifname, unsigned int ifindex,
			     const struct in_addr *groups, int ngroups)
{
	if (ifindex == 0 || ngroups <= 0)
		return 0;

	int raw = socket(AF_INET, SOCK_RAW | SOCK_CLOEXEC, IPPROTO_IGMP);
	if (raw < 0)
		return -1;

	int ttl = 1;
	int loop = 0;
	uint8_t ra[4] = { 0x94, 0x04, 0x00, 0x00 };
	(void)setsockopt(raw, IPPROTO_IP, IP_MULTICAST_TTL, &ttl, sizeof(ttl));
	(void)setsockopt(raw, IPPROTO_IP, IP_MULTICAST_LOOP, &loop, sizeof(loop));
	(void)setsockopt(raw, IPPROTO_IP, IP_OPTIONS, ra, sizeof(ra));
	if (ifname && *ifname)
		(void)setsockopt(raw, SOL_SOCKET, SO_BINDTODEVICE,
				 ifname, (socklen_t)strlen(ifname));

	struct ip_mreqn mreq;
	memset(&mreq, 0, sizeof(mreq));
	mreq.imr_ifindex = (int)ifindex;
	(void)setsockopt(raw, IPPROTO_IP, IP_MULTICAST_IF, &mreq, sizeof(mreq));

	int ver = read_forced_igmp_version(ifname);
	int sent = 0;

	for (int i = 0; i < ngroups; i++) {
		int group_sent = 0;
		if (ver == 0 || ver == 2) {
			uint8_t pkt_v2[8];
			memset(pkt_v2, 0, sizeof(pkt_v2));
			pkt_v2[0] = 0x16; /* IGMPv2 Membership Report */
			memcpy(&pkt_v2[4], &groups[i].s_addr, 4);
			uint16_t csum = igmp_checksum(pkt_v2, sizeof(pkt_v2));
			memcpy(&pkt_v2[2], &csum, 2);

			struct sockaddr_in dst;
			memset(&dst, 0, sizeof(dst));
			dst.sin_family = AF_INET;
			dst.sin_addr = groups[i];
			if (sendto(raw, pkt_v2, sizeof(pkt_v2), MSG_DONTWAIT,
				   (struct sockaddr *)&dst, sizeof(dst)) >= 0)
				group_sent = 1;
		}
		if (ver == 0 || ver == 3) {
			uint8_t pkt_v3[16];
			memset(pkt_v3, 0, sizeof(pkt_v3));
			pkt_v3[0] = 0x22; /* IGMPv3 Membership Report */
			pkt_v3[7] = 1;    /* ngrec = htons(1) */
			pkt_v3[8] = 2;    /* MODE_IS_EXCLUDE */
			memcpy(&pkt_v3[12], &groups[i].s_addr, 4);
			uint16_t csum = igmp_checksum(pkt_v3, sizeof(pkt_v3));
			memcpy(&pkt_v3[2], &csum, 2);

			struct sockaddr_in dst;
			memset(&dst, 0, sizeof(dst));
			dst.sin_family = AF_INET;
			dst.sin_addr.s_addr = htonl(0xe0000016U); /* 224.0.0.22 */
			if (sendto(raw, pkt_v3, sizeof(pkt_v3), MSG_DONTWAIT,
				   (struct sockaddr *)&dst, sizeof(dst)) >= 0)
				group_sent = 1;
		}
		sent += group_sent;
	}

	close(raw);
	return sent;
}

static int apply_membership(int fd, int opt, unsigned int ifindex,
			    const struct in_addr *groups, int ngroups,
			    bool quiet_missing)
{
	int ok = 0;

	for (int i = 0; i < ngroups; i++) {
		struct ip_mreqn mreq;

		memset(&mreq, 0, sizeof(mreq));
		mreq.imr_multiaddr = groups[i];
		mreq.imr_address.s_addr = htonl(INADDR_ANY);
		mreq.imr_ifindex = (int)ifindex;

		if (setsockopt(fd, IPPROTO_IP, opt, &mreq, sizeof(mreq)) == 0) {
			ok++;
		} else if (opt == IP_ADD_MEMBERSHIP && errno == EADDRINUSE) {
			ok++;
		} else if (!(quiet_missing &&
			     (errno == ENODEV || errno == EADDRNOTAVAIL))) {
			char buf[INET_ADDRSTRLEN];

			inet_ntop(AF_INET, &groups[i], buf, sizeof(buf));
			fprintf(stderr, "m2u-joiner: setsockopt(%d) %s ifindex=%u failed: %s\n",
				opt, buf, ifindex, strerror(errno));
		}
	}
	return ok;
}

static void usage(const char *prog)
{
	fprintf(stderr,
		"Usage: %s -i <ifname> [-r <rejoin_sec>] <mcast_ip> [<mcast_ip> ...]\n",
		prog);
}

int main(int argc, char **argv)
{
	const char *ifname = NULL;
	int rejoin_sec = 60;
	struct in_addr groups[MAX_GROUPS];
	int ngroups = 0;
	int opt;

	while ((opt = getopt(argc, argv, "i:r:h")) != -1) {
		switch (opt) {
		case 'i':
			ifname = optarg;
			break;
		case 'r':
			rejoin_sec = atoi(optarg);
			if (rejoin_sec < 0)
				rejoin_sec = 0;
			if (rejoin_sec > 3600)
				rejoin_sec = 3600;
			break;
		default:
			usage(argv[0]);
			return opt == 'h' ? 0 : 2;
		}
	}

	if (!ifname || !*ifname || optind >= argc) {
		usage(argv[0]);
		return 2;
	}

	for (int i = optind; i < argc; i++) {
		struct in_addr a;
		bool dup = false;

		if (inet_pton(AF_INET, argv[i], &a) != 1 || !is_ipv4_mcast(a)) {
			fprintf(stderr, "m2u-joiner: invalid multicast group '%s'\n", argv[i]);
			return 2;
		}
		for (int j = 0; j < ngroups; j++) {
			if (groups[j].s_addr == a.s_addr) {
				dup = true;
				break;
			}
		}
		if (dup)
			continue;
		if (ngroups >= MAX_GROUPS) {
			fprintf(stderr, "m2u-joiner: max %d groups supported\n", MAX_GROUPS);
			break;
		}
		groups[ngroups++] = a;
	}

	if (ngroups == 0) {
		fprintf(stderr, "m2u-joiner: no valid multicast groups\n");
		return 2;
	}

	struct sigaction sa;
	memset(&sa, 0, sizeof(sa));
	sa.sa_handler = handle_signal;
	sigaction(SIGTERM, &sa, NULL);
	sigaction(SIGINT, &sa, NULL);

	int fd = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
	if (fd < 0) {
		perror("m2u-joiner: socket");
		return 1;
	}

	int rcvbuf = 4096;
	(void)setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &rcvbuf, sizeof(rcvbuf));

	unsigned int ifindex = 0;
	bool warned_missing = false;
	while (!g_stop) {
		ifindex = if_nametoindex(ifname);
		if (ifindex != 0)
			break;
		if (!warned_missing) {
			fprintf(stderr, "m2u-joiner: waiting for interface '%s'\n", ifname);
			warned_missing = true;
		}
		struct pollfd pfd = { .fd = -1, .events = 0 };
		poll(&pfd, 1, 1000);
	}
	if (g_stop) {
		close(fd);
		return 0;
	}

	(void)apply_membership(fd, IP_ADD_MEMBERSHIP, ifindex, groups, ngroups, false);
	uint64_t next_refresh_ms = (rejoin_sec > 0)
		? (mono_ms() + (uint64_t)rejoin_sec * 1000ULL)
		: 0;
	warned_missing = false;

	while (!g_stop) {
		uint64_t now = mono_ms();
		int poll_ms = (ifindex == 0) ? 2000 : 5000;
		if (rejoin_sec > 0 && ifindex != 0) {
			if (now >= next_refresh_ms) {
				poll_ms = 0;
			} else {
				uint64_t rem = next_refresh_ms - now;
				if (rem < (uint64_t)poll_ms)
					poll_ms = (int)rem;
			}
		}

		struct pollfd pfd = { .fd = -1, .events = 0 };
		if (poll_ms > 0)
			poll(&pfd, 1, poll_ms);
		if (g_stop)
			break;

		unsigned int cur_idx = if_nametoindex(ifname);
		if (cur_idx == 0) {
			if (ifindex != 0) {
				fprintf(stderr, "m2u-joiner: interface '%s' (ifindex=%u) disappeared; waiting to rejoin\n",
					ifname, ifindex);
				(void)apply_membership(fd, IP_DROP_MEMBERSHIP,
						       ifindex, groups, ngroups, true);
				ifindex = 0;
				warned_missing = true;
			}
			continue;
		}

		if (cur_idx != ifindex) {
			if (ifindex != 0) {
				fprintf(stderr, "m2u-joiner: interface '%s' ifindex changed (%u -> %u); migrating memberships\n",
					ifname, ifindex, cur_idx);
				(void)apply_membership(fd, IP_DROP_MEMBERSHIP,
						       ifindex, groups, ngroups, true);
			} else if (warned_missing) {
				fprintf(stderr, "m2u-joiner: interface '%s' returned (ifindex=%u); rejoining\n",
					ifname, cur_idx);
			}
			warned_missing = false;
			ifindex = cur_idx;
			(void)apply_membership(fd, IP_ADD_MEMBERSHIP,
					       ifindex, groups, ngroups, false);
			if (rejoin_sec > 0)
				next_refresh_ms = mono_ms() + (uint64_t)rejoin_sec * 1000ULL;
			continue;
		}

		if (rejoin_sec > 0 && mono_ms() >= next_refresh_ms) {
			/* Send unsolicited IGMP Membership Reports without dropping kernel
			 * membership first so upstream OLTs with fast-leave never interrupt streams.
			 */
			if (send_igmp_reports(ifname, ifindex, groups, ngroups) < 0)
				fprintf(stderr, "m2u-joiner: raw IGMP report refresh on '%s' failed: %s\n",
					ifname, strerror(errno));
			next_refresh_ms = mono_ms() + (uint64_t)rejoin_sec * 1000ULL;
		}
	}

	if (ifindex != 0)
		(void)apply_membership(fd, IP_DROP_MEMBERSHIP, ifindex, groups, ngroups, true);
	close(fd);
	return 0;
}
