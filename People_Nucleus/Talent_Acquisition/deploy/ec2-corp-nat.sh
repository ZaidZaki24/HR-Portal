#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Moxiv — corporate-network NAT identity for the AK-Moxiv-Dev EC2 box.
#
# The instance presents itself to the corporate network as 192.168.212.68 (the
# address HR/network whitelist), while its real VPC address is 172.31.1.159.
# That identity is built from three pieces, only one of which lives here:
#
#   1. AWS route table  192.168.212.68/32 -> this instance's ENI   (already set)
#   2. ENI SourceDestCheck = false                                 (already set)
#   3. the iptables DNAT/SNAT pair below                           (this script)
#
# ⚠️ WHY THIS SCRIPT EXISTS
# The original rule was written WITHOUT a destination match:
#
#     -A POSTROUTING -s 172.31.1.159/32 -j SNAT --to-source 192.168.212.68
#
# That rewrote the source address of EVERY outbound packet, not just
# corporate-bound ones. The AWS Internet Gateway only translates packets whose
# source is the ENI's own private address, so everything else was silently
# dropped at the VPC edge — the instance had NO internet at all: dnf, pip, npm
# and git all timed out. Scoping the SNAT to corporate destinations fixes that
# while keeping the 192.168.212.68 identity where it is actually wanted.
#
# These rules are runtime-only — nothing on this AMI persists iptables — so
# re-run this after a reboot. Idempotent: safe to run repeatedly.
#
#   sudo bash ec2-corp-nat.sh
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

VPC_IP="${VPC_IP:-172.31.1.159}"       # real address on ens5
CORP_IP="${CORP_IP:-192.168.212.68}"   # identity the corporate side expects
# Destinations that should be seen as coming from CORP_IP. 172.16.0.0/12 is
# deliberately NOT here — it overlaps the VPC's own 172.31.0.0/16 and NATing
# VPC-internal traffic would break it.
CORP_NETS="${CORP_NETS:-10.0.0.0/8 192.168.0.0/16}"

echo "==> clearing any previous rules for $CORP_IP"
# Drop the dangerous unscoped rule if it is still present.
sudo iptables -t nat -D POSTROUTING -s "$VPC_IP/32" -j SNAT --to-source "$CORP_IP" 2>/dev/null || true
for net in $CORP_NETS; do
  sudo iptables -t nat -D POSTROUTING -s "$VPC_IP/32" -d "$net" -j SNAT --to-source "$CORP_IP" 2>/dev/null || true
done
sudo iptables -t nat -D PREROUTING -d "$CORP_IP/32" -j DNAT --to-destination "$VPC_IP" 2>/dev/null || true

echo "==> inbound: $CORP_IP -> $VPC_IP"
sudo iptables -t nat -A PREROUTING -d "$CORP_IP/32" -j DNAT --to-destination "$VPC_IP"

echo "==> outbound: $VPC_IP -> $CORP_IP, for corporate destinations ONLY"
for net in $CORP_NETS; do
  echo "     $net"
  sudo iptables -t nat -A POSTROUTING -s "$VPC_IP/32" -d "$net" -j SNAT --to-source "$CORP_IP"
done

echo
echo "==> nat POSTROUTING now:"
sudo iptables -t nat -S POSTROUTING | grep -v DOCKER

echo
echo "==> sanity: internet egress must still work (this is what the old rule broke)"
if curl -s -o /dev/null --max-time 15 https://github.com; then
  echo "    internet OK"
else
  echo "    !! internet BROKEN — check the rules above before leaving the box"
  exit 1
fi
