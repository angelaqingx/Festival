# Int DNS Failover Fault-Injection Test Runbook

## Purpose and Scope

This runbook validates `CustomerAccountTransport` multi-answer DNS failover on the Int environment (`https://int.artsfestival.online/`). Specifically, it verifies:

- The general DNS-address failover policy (`CUSTOMER_DNS_FAILOVER_POLICY=all-answers|none`).
- The shared ~10-second request timeout budget across failover attempts.
- Immediate DNS lease eviction when all resolved answers are exhausted.
- Structured JSON failover logs emitted under the `customer_account_dns_failover` event name.

## Prerequisites

1. **PR #558 deployed to Int** and serving `https://int.artsfestival.online/`.
2. **Environment file validated** from the repository root:
   ```bash
   ./cloud-setup/02-validate-env.sh
   ```
3. **SSH access with `sudo`** on the Int host to add and remove temporary `iptables` / `ip6tables` rules.
4. **Second terminal tailing structured failover logs** from the backend container:
   ```bash
   docker logs -f festival-cloud-backend-1 2>&1 | grep customer_account_dns_failover
   ```

## Step 1: Identify Backend Container IPs

All fault-injection rules must be scoped strictly to the `DOCKER-USER` chain for the backend container's TCP port 443 egress. Scoping to the container's source IPs and destination port 443 ensures host SSH, Nginx ingress, Postgres, and other containers remain unaffected.

Run the following on the Int host to capture the backend container's current IPv4 and IPv6 addresses:

```bash
BACKEND_V4="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' festival-cloud-backend-1)"
BACKEND_V6="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.GlobalIPv6Address}}{{end}}' festival-cloud-backend-1)"
echo "BACKEND_V4=${BACKEND_V4}"
echo "BACKEND_V6=${BACKEND_V6}"
```

Confirm both variables are non-empty before proceeding.

> **Important:** Recreating the `backend` container (as done in Case B) can change its IPv4/IPv6 addresses. Re-run the `docker inspect` commands above after any container recreation before applying new firewall rules.

---

## Test Cases

### Case A: Dual-Stack Baseline (`all-answers`)

Verify healthy dual-stack behavior before injecting faults.

1. Confirm `CUSTOMER_DNS_FAILOVER_POLICY` is set to `all-answers` (or unset, which defaults to `all-answers`) in `cloud-setup/.env`.
2. On `https://int.artsfestival.online/`, complete:
   - Customer Account login / OAuth discovery.
   - A `cartCreate` checkout flow.
   - Reconciliation.
3. **Expected result:** All flows succeed normally, and the log-tail terminal records **zero** `customer_account_dns_failover` warnings while both IPv4 and IPv6 paths are healthy.

---

### Case B: IPv6 `REJECT` (`all-answers` Recovery vs. `none` Disabled)

Verify that fast IPv6 connection failures recover transparently on IPv4 under `all-answers`, and fail without failover when `CUSTOMER_DNS_FAILOVER_POLICY=none`.

1. **Inject IPv6 `REJECT`:**
   ```bash
   sudo ip6tables -I DOCKER-USER 1 -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   ```
2. **Verify `all-answers` recovery:**
   - Trigger Customer Account login/discovery or checkout requests on `https://int.artsfestival.online/` until an IPv6 answer is attempted.
   - **Expected result:** Requests succeed via IPv4 fallback, and the log-tail terminal emits a `customer_account_dns_failover` entry containing:
     - `outcome: "recovered"`
     - `failedFamily: 6`
     - `recoveredFamily: 4`
3. **Toggle policy to `none`:**
   - Remove the current IPv6 rule before recreating the container:
     ```bash
     sudo ip6tables -D DOCKER-USER -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
     ```
   - Set `CUSTOMER_DNS_FAILOVER_POLICY=none` in `cloud-setup/.env`.
   - Validate the env file and recreate `backend`:
     ```bash
     ./cloud-setup/02-validate-env.sh
     docker compose --env-file cloud-setup/.env -f cloud-setup/compose.yml up -d --no-build --pull never backend
     ```
   - Re-fetch `BACKEND_V4` and `BACKEND_V6` (Step 1) and re-apply the IPv6 `REJECT` rule for the new `BACKEND_V6`:
     ```bash
     sudo ip6tables -I DOCKER-USER 1 -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
     ```
4. **Verify `none` disables failover:**
   - Trigger Customer Account / checkout requests until an IPv6 answer is selected.
   - **Expected result:** The IPv6 attempt fails without falling back to IPv4, and the log-tail terminal emits a `customer_account_dns_failover` entry with:
     - `outcome: "disabled"`
5. **Restore `all-answers` and remove rule:**
   ```bash
   sudo ip6tables -D DOCKER-USER -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   ```
   - Restore `CUSTOMER_DNS_FAILOVER_POLICY=all-answers` (or remove the override) in `cloud-setup/.env`.
   - Re-validate and recreate `backend`:
     ```bash
     ./cloud-setup/02-validate-env.sh
     docker compose --env-file cloud-setup/.env -f cloud-setup/compose.yml up -d --no-build --pull never backend
     ```
   - Re-fetch `BACKEND_V4` and `BACKEND_V6` (Step 1) before starting Case C.

---

### Case C: IPv6 `DROP` (Blackhole Timeout Budget)

Verify that a silent IPv6 blackhole is bounded by the shared ~10-second request timeout budget rather than hanging indefinitely across retries.

1. **Inject IPv6 `DROP`:**
   ```bash
   sudo ip6tables -I DOCKER-USER 1 -s "${BACKEND_V6}" -p tcp --dport 443 -j DROP
   ```
2. **Trigger traffic:**
   - Trigger Customer Account / checkout requests on `https://int.artsfestival.online/` until an IPv6 answer is selected.
   - **Expected result:** Total request latency is capped at roughly 10 seconds by the shared timeout budget, and the log-tail terminal emits a `customer_account_dns_failover` entry with:
     - `outcome: "budget_aborted"`
3. **Remove the IPv6 `DROP` rule:**
   ```bash
   sudo ip6tables -D DOCKER-USER -s "${BACKEND_V6}" -p tcp --dport 443 -j DROP
   ```

---

### Case D: Total Exhaustion and Lease Eviction (IPv4 + IPv6 `REJECT`)

Verify that when all resolved addresses fail, the transport logs exhaustion, evicts the cached DNS lease, and recovers immediately once connectivity returns.

1. **Inject both IPv4 and IPv6 `REJECT` rules:**
   ```bash
   sudo iptables -I DOCKER-USER 1 -s "${BACKEND_V4}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   sudo ip6tables -I DOCKER-USER 1 -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   ```
2. **Trigger traffic and verify exhaustion:**
   - Trigger a Customer Account / checkout request on `https://int.artsfestival.online/`.
   - **Expected result:** The request fails cleanly, and the log-tail terminal emits a `customer_account_dns_failover` entry containing:
     - `outcome: "exhausted"`
     - `leaseEvicted: true`
3. **Remove both rules and verify immediate recovery:**
   ```bash
   sudo iptables -D DOCKER-USER -s "${BACKEND_V4}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   sudo ip6tables -D DOCKER-USER -s "${BACKEND_V6}" -p tcp --dport 443 -j REJECT --reject-with tcp-reset
   ```
   - Immediately retry the Customer Account / checkout request.
   - **Expected result:** Traffic recovers within `< 5s` without waiting out the 60-second DNS lease TTL.

---

## Cleanup and Safety Verification

After completing all cases, confirm the host firewall and backend configuration are back in their normal state:

1. Verify zero leftover test rules in `DOCKER-USER`:
   ```bash
   sudo iptables -L DOCKER-USER -n --line-numbers
   sudo ip6tables -L DOCKER-USER -n --line-numbers
   ```
   Both chains should contain only the default `RETURN` rule (no `REJECT` or `DROP` rules for `BACKEND_V4` or `BACKEND_V6`).
2. Confirm `CUSTOMER_DNS_FAILOVER_POLICY` is set to `all-answers` (or unset default) in `cloud-setup/.env` and passes validation:
   ```bash
   ./cloud-setup/02-validate-env.sh
   ```
3. Run a final sanity check on `https://int.artsfestival.online/` (login/discovery + checkout) and confirm zero `customer_account_dns_failover` warnings are logged.

## Revisit Criteria

Consistent with PR #558 and `packages/backend/src/customer/customer-account-dns-failover.ts`, revisit this application-level DNS failover policy if either of the following changes:

1. Shopify or Cloudflare introduces per-client IP caching or affinity that breaks when failing over across resolved IP addresses or address families.
2. Another infrastructure or runtime layer takes over validated DNS failover for SSRF-pinned egress.
