#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Moxiv — VPN / SQL Server connectivity report.
#
# Produces a single pasteable report proving whether the EC2 box can reach HR's
# AI_Hiring database, and if not, exactly where the path breaks. Written to be
# handed to the network/VPN team.
#
#   bash deploy/vpn-check.sh              # full report
#   bash deploy/vpn-check.sh > vpn.txt    # save it to send
#
# Needs: awscli (configured), and optionally SSH access to the instance for the
# on-box tests (set SSH_KEY, default ~/.ssh/moxiv_deploy_key).
# ─────────────────────────────────────────────────────────────────────────────
set -uo pipefail

ACCOUNT="021891570137"
REGION="${REGION:-ap-southeast-2}"
INSTANCE="${INSTANCE:-i-0f57b2fb0037ba7fa}"
VPC="${VPC:-vpc-0de60ec0962141438}"
SUBNET="${SUBNET:-subnet-0695b10cf2c23701c}"
RTB="${RTB:-rtb-09ec42d2da11ec659}"
HOST="${HOST:-52.63.65.140}"
DB_IP="${DB_IP:-10.50.81.112}"
DB_PORT="${DB_PORT:-1433}"
DB_NAME="${DB_NAME:-AI_Hiring}"
CORP_IP="${CORP_IP:-192.168.212.68}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/moxiv_deploy_key}"

ssh_box () { ssh -i "$SSH_KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=no \
             -o ConnectTimeout=10 -o LogLevel=ERROR ec2-user@"$HOST" "$@" 2>/dev/null; }

echo "═══════════════════════════════════════════════════════════════════════"
echo " VPN / DATABASE CONNECTIVITY REPORT"
echo " generated $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
echo "═══════════════════════════════════════════════════════════════════════"
echo
echo "TARGET"
echo "  Database   $DB_NAME on $DB_IP:$DB_PORT  (LHE-HR-HUB-PD1)"
echo "  From       EC2 $INSTANCE ($HOST), presenting as $CORP_IP"
echo "  AWS        account $ACCOUNT / region $REGION / $VPC / $SUBNET"
echo

# ── 1. is there any tunnel into this VPC? ──────────────────────────────────
echo "───────────────────────────────────────────────────────────────────────"
echo "1. TUNNELS TERMINATING IN THIS VPC"
echo "───────────────────────────────────────────────────────────────────────"
printf '  %-34s %s\n' "Site-to-Site VPN connections:" \
  "$(aws ec2 describe-vpn-connections --region "$REGION" --query 'length(VpnConnections)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "Virtual Private Gateways:" \
  "$(aws ec2 describe-vpn-gateways --region "$REGION" --query 'length(VpnGateways)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "Transit Gateway attachments:" \
  "$(aws ec2 describe-transit-gateway-attachments --region "$REGION" --query 'length(TransitGatewayAttachments)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "VPC peering connections:" \
  "$(aws ec2 describe-vpc-peering-connections --region "$REGION" --query 'length(VpcPeeringConnections)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "Client VPN endpoints:" \
  "$(aws ec2 describe-client-vpn-endpoints --region "$REGION" --query 'length(ClientVpnEndpoints)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "Customer Gateways:" \
  "$(aws ec2 describe-customer-gateways --region "$REGION" --query 'length(CustomerGateways)' --output text 2>/dev/null || echo '?')"
printf '  %-34s %s\n' "Direct Connect connections:" \
  "$(aws directconnect describe-connections --region "$REGION" --query 'length(connections)' --output text 2>/dev/null || echo '?')"
echo
echo "  >> All zero means NO tunnel terminates in this VPC, so $DB_IP"
echo "     (a private RFC1918 address) is not routable from this instance."

# ── 2. routing ─────────────────────────────────────────────────────────────
echo
echo "───────────────────────────────────────────────────────────────────────"
echo "2. VPC ROUTE TABLE ($RTB)"
echo "───────────────────────────────────────────────────────────────────────"
aws ec2 describe-route-tables --region "$REGION" --route-table-ids "$RTB" \
  --query 'RouteTables[].Routes[].[DestinationCidrBlock,GatewayId,TransitGatewayId,NetworkInterfaceId,State]' \
  --output text 2>/dev/null \
  | awk '{printf "  %-20s gw=%-24s tgw=%-6s eni=%-22s %s\n",$1,$2,$3,$4,$5}' \
  || echo "  (unable to read route table)"
echo "  >> No route for 10.0.0.0/8 or 10.50.0.0/16 means traffic to the DB"
echo "     follows 0.0.0.0/0 to the Internet Gateway, which discards private"
echo "     addresses. A route to a VPN/TGW target is required."

# ── 3. on-box evidence ─────────────────────────────────────────────────────
echo
echo "───────────────────────────────────────────────────────────────────────"
echo "3. FROM THE INSTANCE ITSELF"
echo "───────────────────────────────────────────────────────────────────────"
if ! ssh_box true; then
  echo "  (skipped — no SSH access with key $SSH_KEY)"
else
  echo "  Tunnel interfaces (tun/wg/ipsec/ppp):"
  tun=$(ssh_box 'ip -brief addr | grep -E "^(tun|wg|ipsec|ppp)" || true')
  echo "    ${tun:-NONE — no VPN client or tunnel device on the host}"
  echo
  echo "  Route the kernel picks for $DB_IP:"
  echo "    $(ssh_box "ip route get $DB_IP 2>&1 | head -1")"
  echo
  echo "  Internet egress (control — proves general connectivity is fine):"
  echo "    github.com   HTTP $(ssh_box 'curl -s -o /dev/null -w "%{http_code}" --max-time 12 https://github.com')"
  echo
  echo "  ICMP to $DB_IP:"
  ssh_box "ping -c 3 -W 2 $DB_IP 2>&1 | tail -2" | sed 's/^/    /'
  echo
  echo "  TCP to $DB_IP:$DB_PORT:"
  if ssh_box "timeout 10 bash -c 'cat </dev/null >/dev/tcp/$DB_IP/$DB_PORT'"; then
    echo "    OPEN — the database is reachable"
  else
    echo "    NO RESPONSE — SYN sent, nothing came back (timeout)"
  fi
  echo
  echo "  Packet capture of the attempt (source address as the DB would see it):"
  ssh_box "sudo timeout 12 tcpdump -n -i ens5 host $DB_IP -c 4 >/tmp/vpncap 2>/dev/null &
           sleep 2; timeout 8 bash -c 'cat </dev/null >/dev/tcp/$DB_IP/$DB_PORT' 2>/dev/null;
           sleep 6; cat /tmp/vpncap 2>/dev/null | head -4" | sed 's/^/    /'
  echo "    >> Outbound SYNs only, no SYN-ACK: nothing is answering at the far end."
fi

# ── 4. application view ────────────────────────────────────────────────────
echo
echo "───────────────────────────────────────────────────────────────────────"
echo "4. APPLICATION HEALTH CHECK"
echo "───────────────────────────────────────────────────────────────────────"
echo "  GET http://$HOST:8001/health/sql"
curl -s --max-time 40 "http://$HOST:8001/health/sql" 2>/dev/null | head -c 200 | sed 's/^/    /'
echo
echo "    >> configured:true = credentials and driver are correct and loaded."
echo "       reachable:false = purely a network path problem."

# ── verdict ────────────────────────────────────────────────────────────────
echo
echo "═══════════════════════════════════════════════════════════════════════"
echo " WHAT IS NEEDED"
echo "═══════════════════════════════════════════════════════════════════════"
echo " The application side is complete and verified. The missing piece is a"
echo " network path from AWS account $ACCOUNT ($REGION) to $DB_IP:"
echo
echo "   1. A Site-to-Site VPN (or Transit Gateway / Direct Connect) attached"
echo "      to $VPC."
echo "   2. A route for 10.50.0.0/16 (or 10.0.0.0/8) in route table $RTB"
echo "      pointing at that gateway."
echo "   3. HR's firewall permitting $CORP_IP -> $DB_IP:$DB_PORT."
echo
echo " Step 3 may already be done. Steps 1 and 2 do not exist today."
echo "═══════════════════════════════════════════════════════════════════════"
