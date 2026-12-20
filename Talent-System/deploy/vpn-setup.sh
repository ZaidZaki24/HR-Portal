#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Moxiv — bring up the IPsec tunnel from the EC2 box to the corporate network.
#
# Run ON the instance, as the network team's counterpart to the tunnel they
# built on their side. This terminates IPsec on the instance itself (libreswan),
# which is what the existing setup was clearly prepared for: the box already
# presents as 192.168.212.68, SourceDestCheck is off on the ENI, and the VPC
# route table sends 192.168.212.68/32 to this instance's ENI.
#
#   sudo PEER_IP=<their public ip> PSK='<pre-shared key>' bash vpn-setup.sh
#
# Everything else has a sensible default but MUST be confirmed against the
# network team's config — phase 1 / phase 2 proposals have to match exactly on
# both ends or the tunnel silently fails to establish.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

# ── REQUIRED — get these from the network team ─────────────────────────────
PEER_IP="${PEER_IP:?set PEER_IP to the PUBLIC ip of the corporate VPN gateway}"
PSK="${PSK:?set PSK to the pre-shared key}"

# ── Traffic selectors ──────────────────────────────────────────────────────
# LOCAL_TS is what our side presents inside the tunnel. It matches the SNAT
# identity already configured on this box (see ec2-corp-nat.sh) — traffic is
# rewritten to 192.168.212.68 and then encrypted.
LOCAL_TS="${LOCAL_TS:-192.168.212.68/32}"
# What we need to reach on their side. Widen to 10.50.0.0/16 if they expect it.
REMOTE_TS="${REMOTE_TS:-10.50.81.112/32}"

# ── Phase 1 / Phase 2 — MUST match the far end exactly ─────────────────────
IKE_VERSION="${IKE_VERSION:-ikev2}"            # ikev1 | ikev2
# libreswan proposal syntax is encr-integ-dh. For AEAD ciphers (aes_gcm*)
# there is no separate integrity algorithm, so the PRF must be named
# explicitly — "aes_gcm256-modp2048" is parsed as PRF=modp2048 and the
# connection is REJECTED with "IKE PRF algorithm not recognized". The failure
# is only visible in `journalctl -u ipsec`, not in the addconn output.
IKE_PROPOSAL="${IKE_PROPOSAL:-aes256-sha2_256-modp2048}"
ESP_PROPOSAL="${ESP_PROPOSAL:-aes256-sha2_256-modp2048}"
IKE_LIFETIME="${IKE_LIFETIME:-8h}"
SA_LIFETIME="${SA_LIFETIME:-1h}"

# ── Our public identity ────────────────────────────────────────────────────
# The instance holds a private address (172.31.x.x) and the Internet Gateway
# does 1:1 NAT to the public IP, so the peer sees PUBLIC_IP and NAT-T is
# required — hence encapsulation=yes.
PUBLIC_IP="${PUBLIC_IP:-$(curl -s --max-time 5 \
  -H "X-aws-ec2-metadata-token: $(curl -s --max-time 5 -X PUT \
     http://169.254.169.254/latest/api/token \
     -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')" \
  http://169.254.169.254/latest/meta-data/public-ipv4)}"

# The IKE identity we present. Defaults to the corporate inner address because
# that is how the far end has the tunnel configured. NOTE this is only the ID —
# it does NOT change the source address of the packets, which is always the
# public IP (see LOCAL_TS/outer-vs-inner note at the top).
LOCAL_ID="${LOCAL_ID:-192.168.212.68}"

CONN="${CONN:-moxiv-corp}"

echo "==> tunnel parameters"
printf '    %-14s %s\n' \
  "local id"    "$PUBLIC_IP (behind IGW 1:1 NAT -> NAT-T)" \
  "local subnet" "$LOCAL_TS" \
  "peer"        "$PEER_IP" \
  "remote subnet" "$REMOTE_TS" \
  "ike"         "$IKE_VERSION / $IKE_PROPOSAL" \
  "esp"         "$ESP_PROPOSAL"

# libreswan < 5.0 does not accept keyexchange=ikev2 — that spelling arrived in
# 5.0. On 4.x the version is selected with ikev2=insist (v2 only) / never (v1).
case "$IKE_VERSION" in
  ikev2) VERSION_LINE="ikev2=insist" ;;
  ikev1) VERSION_LINE="ikev2=never"  ;;
  *) echo "IKE_VERSION must be ikev1 or ikev2"; exit 1 ;;
esac

echo "==> writing /etc/ipsec.d/$CONN.conf"
sudo tee "/etc/ipsec.d/$CONN.conf" >/dev/null <<CONF
conn $CONN
    type=tunnel
    authby=secret
    $VERSION_LINE
    # our side
    left=%defaultroute
    leftid=$LOCAL_ID
    leftsubnet=$LOCAL_TS
    # their side
    right=$PEER_IP
    rightsubnet=$REMOTE_TS
    # proposals — must match the far end exactly
    ike=$IKE_PROPOSAL
    esp=$ESP_PROPOSAL
    ikelifetime=$IKE_LIFETIME
    salifetime=$SA_LIFETIME
    # The IGW rewrites our source address, so NAT traversal is mandatory.
    encapsulation=yes
    # Keep the tunnel healthy and self-healing.
    dpddelay=30
    dpdtimeout=120
    dpdaction=restart
    auto=start
CONF
sudo chmod 600 "/etc/ipsec.d/$CONN.conf"

echo "==> writing /etc/ipsec.d/$CONN.secrets (0600)"
sudo tee "/etc/ipsec.d/$CONN.secrets" >/dev/null <<SECRET
$LOCAL_ID  $PEER_IP : PSK "$PSK"
$PUBLIC_IP $PEER_IP : PSK "$PSK"
%any       $PEER_IP : PSK "$PSK"
SECRET
sudo chmod 600 "/etc/ipsec.d/$CONN.secrets"

echo "==> enabling ipsec"
sudo systemctl enable --now ipsec >/dev/null 2>&1 || true
sleep 2
sudo ipsec auto --rereadsecrets >/dev/null 2>&1 || true
sudo ipsec auto --delete "$CONN" >/dev/null 2>&1 || true
sudo ipsec auto --add "$CONN"  >/dev/null 2>&1 || true

# A rejected connection is NOT reported by addconn — it exits silently and the
# real reason goes only to pluto's journal. Verify it actually loaded, or the
# next step fails with the useless 'no connection named ...'.
if ! sudo ipsec status 2>/dev/null | grep -q "Total IPsec connections: loaded [1-9]"; then
  echo "FATAL: pluto refused the connection. Reason:"
  sudo journalctl -u ipsec -n 20 --no-pager 2>/dev/null \
    | grep -i "failed to add connection" | tail -3 | sed 's/^/    /'
  exit 1
fi

echo "==> bringing the tunnel up"
sudo ipsec auto --up "$CONN" 2>&1 | tail -12 || true

echo
echo "==> status"
sudo ipsec status "$CONN" 2>&1 | grep -E "STATE_|erouted|established" | tail -6 \
  || echo "    (no established SA — see troubleshooting below)"

echo
echo "==> reachability"
if timeout 10 bash -c "cat </dev/null >/dev/tcp/${REMOTE_TS%%/*}/1433" 2>/dev/null; then
  echo "    ${REMOTE_TS%%/*}:1433 OPEN — tunnel is carrying traffic"
else
  echo "    ${REMOTE_TS%%/*}:1433 not reachable yet"
  echo
  echo "    Troubleshooting:"
  echo "      sudo ipsec status"
  echo "      sudo journalctl -u ipsec -n 50 --no-pager"
  echo "    'no acceptable proposal' => phase1/phase2 mismatch with the far end."
  echo "    No response at all      => UDP 500/4500 blocked, or wrong PEER_IP."
fi
